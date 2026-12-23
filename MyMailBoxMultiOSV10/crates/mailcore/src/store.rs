//! Everything the program knows, in one SQLite file: accounts, folders, messages (with a full-text
//! index), the work waiting for the servers, and the items (events, contacts, tasks, notes, rules …).
use crate::error::{Error, Result};
use crate::mime::{Headers, Parsed, Person};
use crate::util::now;
use rusqlite::{params, params_from_iter, types::Value as Sql, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;

pub struct Store {
    pub db: Connection,
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS secrets(key TEXT PRIMARY KEY, value BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY, position INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS folders(
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  path TEXT NOT NULL, name TEXT NOT NULL, delim TEXT NOT NULL DEFAULT '/', role TEXT NOT NULL DEFAULT '',
  remote INTEGER NOT NULL DEFAULT 0, selectable INTEGER NOT NULL DEFAULT 1, favorite INTEGER NOT NULL DEFAULT 0,
  uid_validity INTEGER NOT NULL DEFAULT 0, synced INTEGER NOT NULL DEFAULT 0, UNIQUE(account_id, path));
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  r_folder INTEGER, uid INTEGER,
  message_id TEXT NOT NULL DEFAULT '', thread TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL DEFAULT '',
  from_name TEXT NOT NULL DEFAULT '', from_email TEXT NOT NULL DEFAULT '', headers TEXT NOT NULL DEFAULT '{}',
  date INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0, preview TEXT NOT NULL DEFAULT '',
  seen INTEGER NOT NULL DEFAULT 0, answered INTEGER NOT NULL DEFAULT 0, forwarded INTEGER NOT NULL DEFAULT 0, draft INTEGER NOT NULL DEFAULT 0,
  flag INTEGER NOT NULL DEFAULT 0, flag_due INTEGER NOT NULL DEFAULT 0, flag_reminder INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0, importance INTEGER NOT NULL DEFAULT 1, categories TEXT NOT NULL DEFAULT '[]',
  attachments INTEGER NOT NULL DEFAULT 0, meeting INTEGER NOT NULL DEFAULT 0, other INTEGER NOT NULL DEFAULT 0,
  snooze INTEGER NOT NULL DEFAULT 0, body INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS m_folder ON messages(folder_id, date DESC);
CREATE INDEX IF NOT EXISTS m_thread ON messages(thread);
CREATE INDEX IF NOT EXISTS m_mid ON messages(message_id);
CREATE UNIQUE INDEX IF NOT EXISTS m_uid ON messages(r_folder, uid) WHERE uid IS NOT NULL;
CREATE TABLE IF NOT EXISTS raws(id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, raw BLOB NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(subject, sender, recipients, body, files, tokenize='trigram');
CREATE TRIGGER IF NOT EXISTS m_del AFTER DELETE ON messages BEGIN DELETE FROM fts WHERE rowid = old.id; DELETE FROM raws WHERE id = old.id; END;
CREATE TABLE IF NOT EXISTS ops(id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, message INTEGER, kind TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', tries INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS o_message ON ops(message);
CREATE TABLE IF NOT EXISTS outbox(message INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, account_id INTEGER NOT NULL, send_at INTEGER NOT NULL, sender TEXT NOT NULL, recipients TEXT NOT NULL, receipt INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', draft TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS popseen(account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, uidl TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(account_id, uidl));
CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY, kind TEXT NOT NULL, parent TEXT NOT NULL DEFAULT '', data TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0, href TEXT NOT NULL DEFAULT '', etag TEXT NOT NULL DEFAULT '', dirty INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS i_kind ON items(kind, parent);
CREATE TABLE IF NOT EXISTS reminded(key TEXT PRIMARY KEY, until INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS replied(account_id INTEGER NOT NULL, email TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(account_id, email));
CREATE TABLE IF NOT EXISTS words(word TEXT PRIMARY KEY, junk INTEGER NOT NULL DEFAULT 0, good INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS people(email TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', used INTEGER NOT NULL DEFAULT 0, last INTEGER NOT NULL DEFAULT 0);
";

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Folder {
    pub id: i64,
    pub account_id: i64,
    pub path: String,
    pub name: String,
    pub delim: String,
    pub role: String,
    pub remote: bool,
    pub selectable: bool,
    pub favorite: bool,
    pub uid_validity: i64,
    pub synced: i64,
    pub unread: i64,
    pub total: i64,
}

/// A line of the message list.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Message {
    pub id: i64,
    pub account_id: i64,
    pub folder_id: i64,
    pub r_folder: Option<i64>,
    pub uid: Option<u32>,
    pub message_id: String,
    pub thread: String,
    pub subject: String,
    pub from_name: String,
    pub from_email: String,
    pub headers: Headers,
    pub date: i64,
    pub size: i64,
    pub preview: String,
    pub seen: bool,
    pub answered: bool,
    pub forwarded: bool,
    pub draft: bool,
    /// 0 none, 1 flagged, 2 done
    pub flag: i64,
    pub flag_due: i64,
    pub flag_reminder: i64,
    pub pinned: bool,
    pub importance: i64,
    pub categories: Vec<String>,
    pub attachments: i64,
    pub meeting: bool,
    pub other: bool,
    pub snooze: i64,
    pub body: i64,
    pub note: String,
    /// Messages of the conversation in this list, and how many of them are unread.
    pub count: i64,
    pub unread: i64,
    pub error: String,
    pub send_at: i64,
}

const COLS: &str = "m.id, m.account_id, m.folder_id, m.r_folder, m.uid, m.message_id, m.thread, m.subject, m.from_name, m.from_email, m.headers, m.date, m.size, m.preview, m.seen, m.answered, m.forwarded, m.draft, m.flag, m.flag_due, m.flag_reminder, m.pinned, m.importance, m.categories, m.attachments, m.meeting, m.other, m.snooze, m.body, m.note";

fn message(r: &Row<'_>) -> rusqlite::Result<Message> {
    Ok(Message {
        id: r.get(0)?, account_id: r.get(1)?, folder_id: r.get(2)?, r_folder: r.get(3)?, uid: r.get(4)?, message_id: r.get(5)?, thread: r.get(6)?, subject: r.get(7)?, from_name: r.get(8)?, from_email: r.get(9)?,
        headers: serde_json::from_str(&r.get::<_, String>(10)?).unwrap_or_default(), date: r.get(11)?, size: r.get(12)?, preview: r.get(13)?, seen: r.get(14)?, answered: r.get(15)?, forwarded: r.get(16)?, draft: r.get(17)?,
        flag: r.get(18)?, flag_due: r.get(19)?, flag_reminder: r.get(20)?, pinned: r.get(21)?, importance: r.get(22)?, categories: serde_json::from_str(&r.get::<_, String>(23)?).unwrap_or_default(), attachments: r.get(24)?,
        meeting: r.get(25)?, other: r.get(26)?, snooze: r.get(27)?, body: r.get(28)?, note: r.get(29)?, count: 1, unread: 0, error: String::new(), send_at: 0,
    })
}

/// What the message list shows.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Query {
    pub folder_id: i64,
    /// Every account's folder of this role ("inbox"), or "unread", "flagged", "snoozed", "pinned", "all".
    pub view: String,
    pub account_id: i64,
    pub search: String,
    /// "", unread, flagged, attachments, toMe, pinned, high, meeting
    pub filter: String,
    /// "", focused, other
    pub tab: String,
    /// date, from, subject, size, importance, flag, attachments
    pub sort: String,
    pub ascending: bool,
    pub conversations: bool,
    pub thread: String,
    pub offset: i64,
    pub limit: i64,
}

fn like(s: &str) -> String {
    format!("%{}%", s.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"))
}

/// Splits "from:kim subject:"big news" report" into (key, value) pairs; plain words have no key.
pub fn search_terms(s: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut word = String::new();
    let mut quoted = false;
    // A quote left open ends with the text.
    let closed = if s.matches('"').count() % 2 == 1 { format!("{s}\"") } else { s.to_string() };
    for c in closed.chars().chain([' ']) {
        if c == '"' {
            quoted = !quoted;
        } else if c.is_whitespace() && !quoted {
            if !word.is_empty() {
                match word.split_once(':') {
                    Some((k, v)) if !v.is_empty() && !v.starts_with("//") && k.trim_start_matches('-').chars().all(char::is_alphabetic) => out.push((k.to_lowercase(), v.to_string())),
                    _ => out.push((String::new(), word.clone())),
                }
                word.clear();
            }
        } else {
            word.push(c);
        }
    }
    out
}

fn day_ms(s: &str) -> Option<i64> {
    let tz = crate::ical::zone(&crate::util::local_zone());
    let today = chrono::Utc::now().with_timezone(&tz).date_naive();
    let d = match s.to_lowercase().as_str() {
        "today" | "오늘" => today,
        "yesterday" | "어제" => today - chrono::Duration::days(1),
        s => {
            if let Some(n) = s.strip_suffix('d').and_then(|n| n.parse::<i64>().ok()) { today - chrono::Duration::days(n.clamp(0, 100_000)) } else { chrono::NaiveDate::parse_from_str(&s.replace(['.', '/'], "-"), "%Y-%m-%d").ok()? }
        }
    };
    Some(crate::ical::moment(d.and_hms_opt(0, 0, 0)?, tz))
}

impl Store {
    pub fn open(path: &Path) -> Result<Store> {
        let db = Connection::open(path)?;
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA temp_store=MEMORY;")?;
        db.execute_batch(SCHEMA)?;
        db.set_prepared_statement_cache_capacity(64);
        let store = Store { db };
        // "On this computer": folders that belong to no server.
        if store.db.query_row("SELECT COUNT(*) FROM accounts WHERE id = 1", [], |r| r.get::<_, i64>(0))? == 0 {
            store.db.execute("INSERT INTO accounts(id, position, data) VALUES(1, 9999, ?1)", [json!({ "kind": "local", "name": "", "enabled": true }).to_string()])?;
            for (path, role) in [("Archive", "archive"), ("Trash", "trash")] {
                store.folder_add(1, path, path, "/", role, false)?;
            }
        }
        Ok(store)
    }

    // ── small values
    pub fn kv(&self, key: &str) -> Value {
        self.db.query_row("SELECT value FROM kv WHERE key = ?1", [key], |r| r.get::<_, String>(0)).optional().ok().flatten().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null)
    }
    pub fn set_kv(&self, key: &str, value: &Value) -> Result<()> {
        self.db.execute("INSERT INTO kv(key, value) VALUES(?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2", params![key, value.to_string()])?;
        Ok(())
    }

    // ── folders
    pub fn folder_add(&self, account: i64, path: &str, name: &str, delim: &str, role: &str, remote: bool) -> Result<i64> {
        self.db.execute("INSERT INTO folders(account_id, path, name, delim, role, remote) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(account_id, path) DO UPDATE SET name=?3, delim=?4, role=?5", params![account, path, name, delim, role, remote])?;
        Ok(self.db.query_row("SELECT id FROM folders WHERE account_id=?1 AND path=?2", params![account, path], |r| r.get(0))?)
    }
    pub fn folders(&self) -> Result<Vec<Folder>> {
        let t = now();
        let mut q = self.db.prepare_cached("SELECT f.id, f.account_id, f.path, f.name, f.delim, f.role, f.remote, f.selectable, f.favorite, f.uid_validity, f.synced,
            (SELECT COUNT(*) FROM messages m WHERE m.folder_id=f.id AND m.gone=0 AND m.seen=0 AND m.snooze<=?1), (SELECT COUNT(*) FROM messages m WHERE m.folder_id=f.id AND m.gone=0 AND m.snooze<=?1) FROM folders f ORDER BY f.account_id, f.name")?;
        let rows = q.query_map([t], |r| Ok(Folder { id: r.get(0)?, account_id: r.get(1)?, path: r.get(2)?, name: r.get(3)?, delim: r.get(4)?, role: r.get(5)?, remote: r.get(6)?, selectable: r.get(7)?, favorite: r.get(8)?, uid_validity: r.get(9)?, synced: r.get(10)?, unread: r.get(11)?, total: r.get(12)? }))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }
    pub fn folder(&self, id: i64) -> Result<Folder> {
        self.db.query_row("SELECT id, account_id, path, name, delim, role, remote, selectable, favorite, uid_validity, synced FROM folders WHERE id=?1", [id], |r| Ok(Folder { id: r.get(0)?, account_id: r.get(1)?, path: r.get(2)?, name: r.get(3)?, delim: r.get(4)?, role: r.get(5)?, remote: r.get(6)?, selectable: r.get(7)?, favorite: r.get(8)?, uid_validity: r.get(9)?, synced: r.get(10)?, unread: 0, total: 0 })).optional()?.ok_or_else(|| Error::new("not-found", format!("folder {id}")))
    }
    pub fn role_folder(&self, account: i64, role: &str) -> Option<i64> {
        self.db.query_row("SELECT id FROM folders WHERE account_id=?1 AND role=?2 ORDER BY id LIMIT 1", params![account, role], |r| r.get(0)).optional().ok().flatten()
    }

    // ── messages
    pub fn message(&self, id: i64) -> Result<Message> {
        self.db.query_row(&format!("SELECT {COLS} FROM messages m WHERE m.id=?1"), [id], message).optional()?.ok_or_else(|| Error::new("not-found", format!("message {id}")))
    }
    pub fn raw(&self, id: i64) -> Result<Option<Vec<u8>>> {
        Ok(self.db.query_row("SELECT raw FROM raws WHERE id=?1", [id], |r| r.get(0)).optional()?)
    }

    fn thread_of(&self, h: &Headers) -> String {
        if let Some(root) = h.references.first() {
            return root.clone();
        }
        if !h.in_reply_to.is_empty() {
            return self.db.query_row("SELECT thread FROM messages WHERE message_id=?1 LIMIT 1", [&h.in_reply_to], |r| r.get(0)).optional().ok().flatten().unwrap_or_else(|| h.in_reply_to.clone());
        }
        if h.message_id.is_empty() { crate::util::random_id() } else { h.message_id.clone() }
    }

    /// Adds a message known by its headers.
    #[allow(clippy::too_many_arguments)]
    pub fn add(&self, account: i64, folder: i64, uid: Option<u32>, h: &Headers, size: i64, received: i64, flags: &[&str]) -> Result<i64> {
        let has = |f: &str| flags.iter().any(|x| x.eq_ignore_ascii_case(f));
        // A date in the future (or none) would pin a message to the top for ever: the arrival counts then.
        let date = if h.date > 0 && h.date < now() + 86_400_000 { h.date } else if received > 0 { received } else { now() };
        let remote = uid.map(|_| folder);
        self.db.prepare_cached("INSERT INTO messages(account_id, folder_id, r_folder, uid, message_id, thread, subject, from_name, from_email, headers, date, size, seen, answered, forwarded, draft, flag, importance, other) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)")?
            .execute(params![account, folder, remote, uid, h.message_id, self.thread_of(h), h.subject, h.from.name, h.from.email.to_lowercase(), serde_json::to_string(h)?, date, size, has("\\Seen"), has("\\Answered"), has("$Forwarded"), has("\\Draft"), has("\\Flagged") as i64, h.importance, h.bulk || h.auto || no_reply(&h.from.email)])?;
        let id = self.db.last_insert_rowid();
        let join = |v: &[Person]| v.iter().map(|p| format!("{} {}", p.name, p.email)).collect::<Vec<_>>().join(" ");
        self.db.prepare_cached("INSERT INTO fts(rowid, subject, sender, recipients, body, files) VALUES(?1,?2,?3,?4,'','')")?.execute(params![id, h.subject, format!("{} {}", h.from.name, h.from.email), format!("{} {} {}", join(&h.to), join(&h.cc), join(&h.bcc))])?;
        Ok(id)
    }

    /// Stores the body of a message and indexes its text.
    pub fn set_raw(&self, id: i64, raw: &[u8]) -> Result<Parsed> {
        let p = crate::mime::parse(raw);
        let text = if p.text.trim().is_empty() { crate::mime::html_to_text(&p.html) } else { p.text.clone() };
        let files: Vec<&str> = p.attachments.iter().filter(|a| !a.inline).map(|a| a.name.as_str()).collect();
        self.db.execute("INSERT OR REPLACE INTO raws(id, raw) VALUES(?1, ?2)", params![id, raw])?;
        self.db.execute("UPDATE messages SET body=1, preview=?2, attachments=?3, meeting=?4, headers=?5, size=MAX(size, ?6) WHERE id=?1", params![id, crate::mime::preview(&text), files.len() as i64, !p.calendar.is_empty(), serde_json::to_string(&p.headers)?, raw.len() as i64])?;
        let indexed: String = text.chars().take(200_000).collect();
        self.db.execute("UPDATE fts SET body=?2, files=?3 WHERE rowid=?1", params![id, indexed, files.join(" ")])?;
        Ok(p)
    }

    pub fn add_raw(&self, account: i64, folder: i64, raw: &[u8], received: i64, flags: &[&str]) -> Result<i64> {
        let h = crate::mime::parse(raw).headers;
        let id = self.add(account, folder, None, &h, raw.len() as i64, received, flags)?;
        self.set_raw(id, raw)?;
        Ok(id)
    }

    pub fn list(&self, q: &Query, my_addresses: &[String]) -> Result<(Vec<Message>, i64)> {
        let mut cond: Vec<String> = vec!["m.gone=0".into()];
        let mut args: Vec<Sql> = Vec::new();
        let mut arg = |v: Sql| { args.push(v); format!("?{}", args.len()) };
        let t = now();
        let searching = !q.search.trim().is_empty();
        let mut outbox = false;
        if !q.thread.is_empty() {
            let a = arg(q.thread.clone().into());
            cond.push(format!("m.thread={a}"));
        } else if q.folder_id > 0 {
            let a = arg(q.folder_id.into());
            cond.push(format!("m.folder_id={a}"));
            outbox = self.folder(q.folder_id).is_ok_and(|f| f.role == "outbox");
        } else {
            let not_bin = "m.folder_id NOT IN (SELECT id FROM folders WHERE role IN ('trash','junk','outbox','drafts'))";
            match q.view.as_str() {
                "unread" => cond.push(format!("m.seen=0 AND {not_bin}")),
                "flagged" => cond.push(format!("m.flag=1 AND {not_bin}")),
                "pinned" => cond.push("m.pinned=1".into()),
                "snoozed" => cond.push(format!("m.snooze>{t}")),
                "" | "all" => cond.push("m.folder_id NOT IN (SELECT id FROM folders WHERE role IN ('trash','junk','outbox'))".into()),
                role => {
                    outbox = role == "outbox";
                    let a = arg(role.to_string().into());
                    cond.push(format!("m.folder_id IN (SELECT id FROM folders WHERE role={a})"));
                }
            }
        }
        if q.account_id > 0 {
            let a = arg(q.account_id.into());
            cond.push(format!("m.account_id={a}"));
        }
        if q.view != "snoozed" && !searching && q.thread.is_empty() {
            cond.push(format!("m.snooze<={t}"));
        }
        let mine = |arg: &mut dyn FnMut(Sql) -> String| {
            let any: Vec<String> = my_addresses.iter().map(|a| { let p = arg(like(a).into()); format!("f.recipients LIKE {p} ESCAPE '\\'") }).collect();
            if any.is_empty() { "0".to_string() } else { format!("({})", any.join(" OR ")) }
        };
        match q.filter.as_str() {
            "unread" => cond.push("m.seen=0".into()),
            "flagged" => cond.push("m.flag=1".into()),
            "attachments" => cond.push("m.attachments>0".into()),
            "pinned" => cond.push("m.pinned=1".into()),
            "high" => cond.push("m.importance=2".into()),
            "meeting" => cond.push("m.meeting=1".into()),
            "toMe" => { let c = mine(&mut arg); cond.push(c); }
            _ => {}
        }
        match q.tab.as_str() {
            "focused" => cond.push("m.other=0".into()),
            "other" => cond.push("m.other=1".into()),
            _ => {}
        }
        for (key, value) in search_terms(&q.search) {
            let (not, key) = key.strip_prefix('-').map(|k| (true, k.to_string())).unwrap_or((false, key));
            let (not, value) = if key.is_empty() && value.len() > 1 && value.starts_with('-') { (true, value[1..].to_string()) } else { (not, value) };
            let mut text = |cols: &[&str]| { let p = arg(like(&value).into()); format!("({})", cols.iter().map(|c| format!("f.{c} LIKE {p} ESCAPE '\\'")).collect::<Vec<_>>().join(" OR ")) };
            let c = match (key.as_str(), value.to_lowercase().as_str()) {
                ("from" | "보낸사람", _) => text(&["sender"]),
                ("to" | "cc" | "받는사람", _) => text(&["recipients"]),
                ("subject" | "제목", _) => text(&["subject"]),
                ("body" | "본문", _) => text(&["body"]),
                ("file" | "attachment" | "첨부", _) => text(&["files"]),
                ("has", "attachment" | "attachments" | "file") => "m.attachments>0".into(),
                ("has", "flag") => "m.flag=1".into(),
                ("is", "unread") => "m.seen=0".into(),
                ("is", "read") => "m.seen=1".into(),
                ("is", "flagged") => "m.flag=1".into(),
                ("is", "pinned") => "m.pinned=1".into(),
                ("is", "answered" | "replied") => "m.answered=1".into(),
                ("is", "important") => "m.importance=2".into(),
                ("category" | "범주", _) => { let p = arg(like(&serde_json::to_string(&value)?).into()); format!("m.categories LIKE {p} ESCAPE '\\'") }
                ("before" | "이전", v) => day_ms(v).map(|d| format!("m.date<{d}")).unwrap_or("1".into()),
                ("after" | "since" | "이후", v) => day_ms(v).map(|d| format!("m.date>={d}")).unwrap_or("1".into()),
                ("larger" | "smaller", v) => {
                    let n: f64 = v.trim_end_matches(|c: char| c.is_alphabetic()).parse().unwrap_or(0.0);
                    let unit = if v.contains('m') { 1_048_576.0 } else if v.contains('k') { 1024.0 } else { 1.0 };
                    format!("m.size{}{}", if key == "larger" { '>' } else { '<' }, (n * unit) as i64)
                }
                ("in" | "folder" | "폴더", _) => { let p = arg(like(&value).into()); format!("m.folder_id IN (SELECT id FROM folders WHERE name LIKE {p} ESCAPE '\\' OR role LIKE {p} ESCAPE '\\')") }
                _ => text(&["subject", "sender", "recipients", "body", "files"]),
            };
            cond.push(if not { format!("NOT {c}") } else { c });
        }
        let join = if cond.iter().any(|c| c.contains("f.")) { "JOIN fts f ON f.rowid=m.id" } else { "" };
        let from = format!("FROM messages m {join} WHERE {}", cond.join(" AND "));
        let dir = if q.ascending { "ASC" } else { "DESC" };
        let order = match q.sort.as_str() {
            "from" => format!("LOWER(CASE WHEN from_name='' THEN from_email ELSE from_name END) {}", if q.ascending { "ASC" } else { "DESC" }),
            "subject" => format!("LOWER(subject) {dir}"),
            "size" => format!("size {dir}"),
            "importance" => format!("importance {dir}"),
            "flag" => format!("flag=1 {dir}"),
            "attachments" => format!("attachments>0 {dir}"),
            _ => format!("date {dir}"),
        };
        let (off, lim) = (q.offset.max(0), if q.limit > 0 { q.limit.min(1000) } else { 100 });
        let group = q.conversations && q.thread.is_empty() && !outbox;
        let (partition, one) = if group { ("PARTITION BY m.thread", "WHERE rn=1") } else { ("PARTITION BY m.id", "") };
        let sql = format!("SELECT * FROM (SELECT {COLS}, COUNT(*) OVER({partition}) AS n, SUM(m.seen=0) OVER({partition}) AS u, ROW_NUMBER() OVER({partition} ORDER BY m.date DESC, m.id DESC) AS rn, MAX(m.pinned) OVER({partition}) AS pin {from}) {one} ORDER BY pin DESC, {order}, date DESC, id DESC LIMIT {lim} OFFSET {off}");
        let mut st = self.db.prepare_cached(&sql)?;
        let mut rows: Vec<Message> = st.query_map(params_from_iter(args.iter()), |r| { let mut m = message(r)?; m.count = r.get(30)?; m.unread = r.get(31)?; Ok(m) })?.collect::<rusqlite::Result<_>>()?;
        let total = self.db.prepare_cached(&format!("SELECT COUNT({}) {from}", if group { "DISTINCT m.thread" } else { "*" }))?.query_row(params_from_iter(args.iter()), |r| r.get(0))?;
        for m in rows.iter_mut().filter(|_| outbox) {
            if let Some((at, error)) = self.db.query_row("SELECT send_at, error FROM outbox WHERE message=?1", [m.id], |r| Ok((r.get(0)?, r.get(1)?))).optional()? {
                m.send_at = at;
                m.error = error;
            }
        }
        Ok((rows, total))
    }

    pub fn queue(&self, account: i64, message: Option<i64>, kind: &str, data: Value) -> Result<()> {
        self.db.execute("INSERT INTO ops(account_id, message, kind, data) VALUES(?1,?2,?3,?4)", params![account, message, kind, data.to_string()])?;
        Ok(())
    }

    // ── items
    pub fn items(&self, kind: &str, parent: &str) -> Result<Vec<Value>> {
        let mut q = self.db.prepare_cached("SELECT id, data, parent FROM items WHERE kind=?1 AND gone=0 AND (?2='' OR parent=?2) ORDER BY position, updated, id")?;
        let rows = q.query_map([kind, parent], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))?;
        let mut out = Vec::new();
        for row in rows {
            let (id, data, parent) = row?;
            if let Ok(Value::Object(mut o)) = serde_json::from_str(&data) {
                o.insert("id".into(), id.into());
                if !parent.is_empty() { o.insert("parent".into(), parent.into()); }
                out.push(Value::Object(o));
            }
        }
        Ok(out)
    }
    pub fn item(&self, id: &str) -> Result<Option<Value>> {
        let row: Option<(String, String)> = self.db.query_row("SELECT data, parent FROM items WHERE id=?1 AND gone=0", [id], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
        Ok(row.and_then(|(d, p)| serde_json::from_str::<Value>(&d).ok().map(|mut v| { v["id"] = id.into(); if !p.is_empty() { v["parent"] = p.into(); } v })))
    }
    /// Saves an item; a missing id is made. `dirty`: it still has to go to its server.
    pub fn put_item(&self, kind: &str, item: &Value, dirty: bool) -> Result<String> {
        let id = item["id"].as_str().filter(|s| !s.is_empty()).map(String::from).unwrap_or_else(crate::util::random_id);
        let parent = item["parent"].as_str().or_else(|| item["calendarId"].as_str()).or_else(|| item["bookId"].as_str()).or_else(|| item["listId"].as_str()).unwrap_or("");
        let position = item["position"].as_i64().unwrap_or(0);
        let mut data = item.clone();
        if let Value::Object(o) = &mut data { o.remove("parent"); o.insert("id".into(), id.clone().into()); }
        self.db.execute("INSERT INTO items(id, kind, parent, data, position, updated, dirty) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(id) DO UPDATE SET parent=?3, data=?4, position=?5, updated=?6, dirty=MAX(dirty, ?7), gone=0", params![id, kind, parent, data.to_string(), position, now(), dirty])?;
        Ok(id)
    }
    /// Removes an item; one that lives on a server is only marked until the server knows.
    pub fn delete_item(&self, id: &str) -> Result<()> {
        self.db.execute("UPDATE items SET gone=1, dirty=1 WHERE id=?1 AND href<>''", [id])?;
        self.db.execute("DELETE FROM items WHERE id=?1 AND href=''", [id])?;
        Ok(())
    }

    /// Someone written to or heard from: for suggestions while typing an address.
    pub fn met(&self, p: &Person, weight: i64) -> Result<()> {
        if p.email.contains('@') && !no_reply(&p.email) {
            self.db.prepare_cached("INSERT INTO people(email, name, used, last) VALUES(?1,?2,?3,?4) ON CONFLICT(email) DO UPDATE SET name=CASE WHEN ?2='' THEN name ELSE ?2 END, used=used+?3, last=?4")?.execute(params![p.email.to_lowercase(), p.name, weight, now()])?;
        }
        Ok(())
    }
}

pub fn no_reply(email: &str) -> bool {
    let e = email.to_lowercase();
    ["noreply", "no-reply", "no_reply", "donotreply", "do-not-reply", "newsletter", "notification", "mailer-daemon", "bounce", "marketing", "promo"].iter().any(|w| e.contains(w))
}
