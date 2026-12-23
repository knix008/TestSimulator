//! The running program: accounts, one worker thread an account, the clock (outbox, reminders,
//! snoozed mail) and the news the page listens to.
use crate::error::{err, Error, Result};
use crate::imap::Imap;
use crate::mime::{Outgoing, Person};
use crate::net::{Login, Server};
use crate::oauth;
use crate::secrets::Vault;
use crate::store::Store;
use crate::util::now;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Account {
    pub id: i64,
    /// imap, pop3 or local
    pub kind: String,
    pub name: String,
    pub email: String,
    pub display_name: String,
    pub user: String,
    pub incoming: Server,
    pub outgoing: Server,
    /// Empty: the same name and password as for receiving.
    pub smtp_user: String,
    pub smtp_auth: bool,
    /// password or oauth
    pub auth: String,
    pub oauth: oauth::Client,
    pub color: String,
    pub signature_new: String,
    pub signature_reply: String,
    pub save_sent: bool,
    pub enabled: bool,
    /// How far back mail is fetched, in days; 0: everything.
    pub sync_days: i64,
    pub sync_minutes: i64,
    pub leave_on_server: bool,
    pub delete_after_days: i64,
    pub aliases: Vec<Person>,
    pub reply_to: String,
}

impl Default for Account {
    fn default() -> Self {
        Account {
            id: 0, kind: "imap".into(), name: String::new(), email: String::new(), display_name: String::new(), user: String::new(), incoming: Server::default(), outgoing: Server::default(), smtp_user: String::new(), smtp_auth: true,
            auth: "password".into(), oauth: Default::default(), color: String::new(), signature_new: String::new(), signature_reply: String::new(), save_sent: true, enabled: true, sync_days: 365, sync_minutes: 5, leave_on_server: true, delete_after_days: 0, aliases: Vec::new(), reply_to: String::new(),
        }
    }
}

impl Account {
    pub fn login_name(&self) -> &str {
        if self.user.is_empty() { &self.email } else { &self.user }
    }
}

/// News for the page, numbered so nobody misses any.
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

#[derive(Default)]
pub struct Worker {
    pub stop: AtomicBool,
    /// There is work: changes waiting for the server.
    pub wake: AtomicBool,
    /// The user asked for new mail: look into every folder.
    pub full: AtomicBool,
}

pub struct Engine {
    pub dir: PathBuf,
    store: Mutex<Store>,
    pub vault: Vault,
    pub bus: Bus,
    pub workers: Mutex<HashMap<i64, Arc<Worker>>>,
    pub status: Mutex<HashMap<i64, Value>>,
    pub sign_ins: Mutex<HashMap<String, (oauth::Pending, Option<Result<oauth::Tokens>>)>>,
    pub fetchers: Mutex<HashMap<i64, Imap>>,
    pub offline: AtomicBool,
    stop: AtomicBool,
    told: Mutex<HashSet<String>>,
}

impl Engine {
    /// `system_vault`: keep the key in the operating system's vault. `run`: start the workers.
    pub fn open(dir: &Path, system_vault: bool, run: bool) -> Result<Arc<Engine>> {
        std::fs::create_dir_all(dir)?;
        let store = Store::open(&dir.join("mail.db"))?;
        let vault = Vault::open(dir, system_vault)?;
        let offline = store.kv("offline").as_bool().unwrap_or(false);
        let e = Arc::new(Engine {
            dir: dir.to_path_buf(), store: Mutex::new(store), vault, bus: Bus::default(), workers: Default::default(), status: Default::default(), sign_ins: Default::default(), fetchers: Default::default(),
            offline: AtomicBool::new(offline), stop: AtomicBool::new(false), told: Default::default(),
        });
        crate::pim::first_run(&e)?;
        if run {
            for a in e.accounts()? {
                e.start_worker(&a);
            }
            let clock = Arc::downgrade(&e);
            std::thread::Builder::new().name("clock".into()).spawn(move || {
                let mut n = 0u64;
                while let Some(e) = clock.upgrade() {
                    if e.stop.load(SeqCst) {
                        break;
                    }
                    e.tick(n);
                    n += 1;
                    drop(e);
                    std::thread::sleep(Duration::from_millis(500));
                }
            })?;
        }
        Ok(e)
    }

    pub fn store(&self) -> MutexGuard<'_, Store> {
        self.store.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn close(&self) {
        self.stop.store(true, SeqCst);
        for w in self.workers.lock().unwrap().values() {
            w.stop.store(true, SeqCst);
        }
    }
    pub fn closing(&self) -> bool {
        self.stop.load(SeqCst)
    }
    pub fn changed(&self, what: &str) {
        self.bus.send(json!({ "type": "changed", "what": what }));
    }

    // ── accounts
    pub fn accounts(&self) -> Result<Vec<Account>> {
        let s = self.store();
        let mut q = s.db.prepare("SELECT id, data FROM accounts ORDER BY position, id")?;
        let rows = q.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
        let mut out = Vec::new();
        for row in rows {
            let (id, data) = row?;
            let mut a: Account = serde_json::from_str(&data)?;
            a.id = id;
            out.push(a);
        }
        Ok(out)
    }
    pub fn account(&self, id: i64) -> Result<Account> {
        self.accounts()?.into_iter().find(|a| a.id == id).ok_or_else(|| Error::new("not-found", format!("account {id}")))
    }
    pub fn my_addresses(&self) -> Vec<String> {
        self.accounts().unwrap_or_default().iter().flat_map(|a| std::iter::once(a.email.clone()).chain(a.aliases.iter().map(|p| p.email.clone()))).filter(|e| !e.is_empty()).map(|e| e.to_lowercase()).collect()
    }

    /// Saves an account (id 0: a new one); `secrets` are passwords: { password, smtpPassword }.
    pub fn save_account(self: &Arc<Self>, mut a: Account, secrets: &Value) -> Result<i64> {
        if a.kind != "local" && !a.email.contains('@') {
            return err("address", &a.email);
        }
        {
            let s = self.store();
            if a.id == 0 {
                let position: i64 = s.db.query_row("SELECT COALESCE(MAX(position),0)+1 FROM accounts WHERE id<>1", [], |r| r.get(0))?;
                s.db.execute("INSERT INTO accounts(position, data) VALUES(?1, ?2)", params![position, serde_json::to_string(&a)?])?;
                a.id = s.db.last_insert_rowid();
                let folders: &[(&str, &str)] = if a.kind == "pop3" { &[("Inbox", "inbox"), ("Drafts", "drafts"), ("Sent", "sent"), ("Junk", "junk"), ("Archive", "archive"), ("Trash", "trash"), ("Outbox", "outbox")] } else { &[("\u{1}Outbox", "outbox")] };
                for (path, role) in folders {
                    s.folder_add(a.id, path, path.trim_start_matches('\u{1}'), "/", role, false)?;
                }
            }
            s.db.execute("UPDATE accounts SET data=?2 WHERE id=?1", params![a.id, serde_json::to_string(&a)?])?;
            for (field, key) in [("password", "password"), ("smtpPassword", "smtp")] {
                if let Some(p) = secrets[field].as_str() {
                    self.vault.set(&s, &format!("{key}:{}", a.id), p)?;
                }
            }
        }
        if let Some(t) = secrets["signIn"].as_str() {
            let done = self.sign_ins.lock().unwrap().remove(t).and_then(|p| p.1);
            match done {
                Some(Ok(tokens)) => self.vault.set(&self.store(), &format!("oauth:{}", a.id), &serde_json::to_string(&tokens)?)?,
                Some(Err(e)) => return Err(e),
                None => {}
            }
        }
        self.fetchers.lock().unwrap().remove(&a.id);
        self.start_worker(&a);
        self.changed("accounts");
        Ok(a.id)
    }

    pub fn delete_account(&self, id: i64) -> Result<()> {
        if id == 1 {
            return err("protected", "");
        }
        if let Some(w) = self.workers.lock().unwrap().remove(&id) {
            w.stop.store(true, SeqCst);
        }
        self.fetchers.lock().unwrap().remove(&id);
        self.status.lock().unwrap().remove(&id);
        let s = self.store();
        s.db.execute("DELETE FROM messages WHERE account_id=?1", [id])?;
        s.db.execute("DELETE FROM accounts WHERE id=?1", [id])?;
        for key in ["password", "smtp", "oauth"] {
            self.vault.set(&s, &format!("{key}:{id}"), "")?;
        }
        drop(s);
        self.changed("accounts");
        Ok(())
    }

    /// The password, or a fresh access token.
    pub fn login(&self, a: &Account) -> Result<Login> {
        if a.auth == "oauth" {
            let key = format!("oauth:{}", a.id);
            let saved = self.vault.get(&self.store(), &key)?.ok_or_else(|| Error::new("no-password", &a.email))?;
            let mut t: oauth::Tokens = serde_json::from_str(&saved)?;
            if t.expires < now() {
                t = oauth::refresh(&a.oauth, &t)?;
                self.vault.set(&self.store(), &key, &serde_json::to_string(&t)?)?;
            }
            return Ok(Login::Token(t.access));
        }
        self.vault.get(&self.store(), &format!("password:{}", a.id))?.map(Login::Password).ok_or_else(|| Error::new("no-password", &a.email))
    }

    fn start_worker(self: &Arc<Self>, a: &Account) {
        let mut workers = self.workers.lock().unwrap();
        if let Some(old) = workers.remove(&a.id) {
            old.stop.store(true, SeqCst);
        }
        if a.kind == "local" || !a.enabled || a.incoming.host.is_empty() {
            self.status.lock().unwrap().remove(&a.id);
            return;
        }
        let w = Arc::new(Worker::default());
        w.full.store(true, SeqCst);
        workers.insert(a.id, w.clone());
        let (me, id) = (Arc::downgrade(self), a.id);
        let _ = std::thread::Builder::new().name(format!("account-{id}")).spawn(move || crate::sync::work(me, id, w));
    }

    /// Tells an account's worker about waiting changes.
    pub fn wake(&self, account: i64) {
        if let Some(w) = self.workers.lock().unwrap().get(&account) {
            w.wake.store(true, SeqCst);
        }
    }
    pub fn sync_now(&self, account: i64) {
        for (id, w) in self.workers.lock().unwrap().iter() {
            if account == 0 || *id == account {
                w.full.store(true, SeqCst);
                w.wake.store(true, SeqCst);
            }
        }
    }
    pub fn set_status(&self, account: i64, state: &str, error: Option<&Error>) {
        let mut all = self.status.lock().unwrap();
        let last = if state == "ok" { now() } else { all.get(&account).and_then(|s| s["last"].as_i64()).unwrap_or(0) };
        let v = json!({ "type": "status", "accountId": account, "state": state, "error": error.map(|e| e.to_string()).unwrap_or_default(), "last": last });
        if all.get(&account) != Some(&v) {
            all.insert(account, v.clone());
            self.bus.send(v);
        }
    }

    // ── the clock
    fn tick(self: &Arc<Self>, n: u64) {
        if !self.offline.load(SeqCst) {
            crate::outbox::send_due(self);
        }
        if n % 10 == 0 {
            let due = self.store().db.execute("UPDATE messages SET snooze=0, seen=0, date=?1 WHERE snooze>0 AND snooze<=?1", [now()]).unwrap_or(0);
            if due > 0 {
                self.bus.send(json!({ "type": "snoozed", "count": due }));
                self.changed("mail");
            }
            let list = crate::pim::reminders(self).unwrap_or_default();
            let mut told = self.told.lock().unwrap();
            let keys: HashSet<String> = list.iter().filter_map(|r| r["key"].as_str().map(String::from)).collect();
            if keys.iter().any(|k| !told.contains(k)) {
                self.bus.send(json!({ "type": "reminder", "count": keys.len() }));
            }
            *told = keys;
        }
        // Subscribed and shared calendars and address books: every 15 minutes, and soon after a change.
        if n % 1800 == 20 || (n % 10 == 5 && self.store().db.query_row("SELECT EXISTS(SELECT 1 FROM items WHERE dirty=1)", [], |r| r.get::<_, bool>(0)).unwrap_or(false)) {
            if !self.offline.load(SeqCst) {
                let _ = crate::pim::sync_all(self, n % 1800 == 20);
            }
        }
        if n % 7200 == 60 {
            let _ = self.tidy();
        }
    }

    /// Old deleted mail and junk, as the settings say.
    fn tidy(&self) -> Result<()> {
        let days = self.store().kv("settings")["emptyAfterDays"].as_i64().unwrap_or(0);
        if days > 0 {
            let ids: Vec<i64> = {
                let s = self.store();
                let mut q = s.db.prepare("SELECT m.id FROM messages m JOIN folders f ON f.id=m.folder_id WHERE f.role IN ('trash','junk') AND m.gone=0 AND m.date<?1 LIMIT 2000")?;
                let rows = q.query_map([now() - days * 86_400_000], |r| r.get(0))?;
                rows.collect::<rusqlite::Result<_>>()?
            };
            if !ids.is_empty() {
                crate::actions::delete(self, &ids, true)?;
            }
        }
        Ok(())
    }

    pub fn settings(&self) -> Value {
        self.store().kv("settings")
    }

    /// Sends a message the program writes itself (an automatic reply, a meeting answer).
    pub fn send_own(&self, account: i64, mut m: Outgoing) -> Result<i64> {
        m.account_id = account;
        crate::outbox::submit(self, m, 0, 0, None)
    }
}
