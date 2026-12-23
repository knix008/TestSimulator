//! Keeping the mail here and on the servers the same.
use crate::engine::{Account, Engine, Worker};
use crate::error::{Error, Result};
use crate::imap::{uid_set, Fetched, Imap};
use crate::pop3::Pop3;
use crate::store::Folder;
use crate::util::now;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::Ordering::SeqCst;
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

/// One account's thread.
pub fn work(engine: Weak<Engine>, id: i64, w: Arc<Worker>) {
    let mut imap: Option<Imap> = None;
    let mut failures = 0u32;
    let mut deep = true;
    loop {
        let Some(e) = engine.upgrade() else { return };
        if w.stop.load(SeqCst) || e.closing() {
            break;
        }
        if e.offline.load(SeqCst) {
            e.set_status(id, "offline", None);
            imap = None;
            drop(e);
            std::thread::sleep(Duration::from_millis(400));
            continue;
        }
        let Ok(a) = e.account(id) else { return };
        w.wake.store(false, SeqCst);
        let full = w.full.swap(false, SeqCst);
        let result = if a.kind == "pop3" { if full { e.set_status(id, "syncing", None); pop(&e, &a) } else { Ok(()) } } else { round(&e, &a, &w, &mut imap, full, deep) };
        let wait = match &result {
            Ok(()) => {
                failures = 0;
                deep = false;
                e.set_status(id, "ok", None);
                Duration::from_secs(a.sync_minutes.clamp(1, 1440) as u64 * 60)
            }
            Err(error) => {
                imap = None;
                e.set_status(id, if error.code == "login" || error.code == "no-password" || error.code == "oauth" { "login" } else { "error" }, Some(error));
                if full {
                    w.full.store(true, SeqCst);
                }
                failures += 1;
                // A wrong password is not tried again and again: servers lock accounts for that.
                if error.is_network() { Duration::from_secs(15 * u64::from(failures.min(12))) } else { Duration::from_secs(600) }
            }
        };
        let until = Instant::now() + wait;
        if let (Ok(()), Some(conn)) = (&result, imap.as_mut()) {
            if conn.has("IDLE") {
                // Servers end an IDLE after 30 minutes: renewed well before.
                let until = until.min(Instant::now() + Duration::from_secs(20 * 60));
                let inbox = { let s = e.store(); s.role_folder(id, "inbox").and_then(|f| s.folder(f).ok()) };
                let r = inbox.map(|f| conn.ensure(&f.path)).unwrap_or(Ok(())).and_then(|_| conn.idle(until, || w.wake.load(SeqCst) || w.stop.load(SeqCst) || e.closing() || e.offline.load(SeqCst)));
                match r {
                    Ok(true) => continue,
                    Ok(false) => {
                        if Instant::now() >= until {
                            w.full.store(true, SeqCst);
                        }
                        continue;
                    }
                    Err(_) => {
                        imap = None;
                        w.full.store(true, SeqCst);
                        continue;
                    }
                }
            }
        }
        drop(e);
        while Instant::now() < until && !w.wake.load(SeqCst) && !w.stop.load(SeqCst) {
            if engine.upgrade().is_none_or(|e| e.closing() || e.offline.load(SeqCst)) {
                break;
            }
            std::thread::sleep(Duration::from_millis(150));
        }
        if Instant::now() >= until {
            w.full.store(true, SeqCst);
        }
    }
    if let Some(mut i) = imap {
        i.logout();
    }
}

fn round(e: &Arc<Engine>, a: &Account, w: &Worker, slot: &mut Option<Imap>, full: bool, deep: bool) -> Result<()> {
    if slot.is_none() {
        e.set_status(a.id, "syncing", None);
        *slot = Some(Imap::connect(&a.incoming, a.login_name(), &e.login(a)?)?);
    }
    let imap = slot.as_mut().unwrap();
    push(e, a, imap)?;
    if full {
        e.set_status(a.id, "syncing", None);
        folders(e, a, imap)?;
    }
    let mut list: Vec<Folder> = e.store().folders()?.into_iter().filter(|f| f.account_id == a.id && f.remote && f.selectable && f.role != "all").collect();
    list.sort_by_key(|f| match f.role.as_str() { "inbox" => 0, "sent" => 1, "drafts" => 2, "" => 3, _ => 4 });
    for f in &list {
        if full || f.role == "inbox" {
            match folder(e, a, imap, f, deep) {
                // One folder the server will not open is no reason to stop.
                Err(x) if x.code == "server" => e.bus.send(json!({ "type": "warning", "accountId": a.id, "text": format!("{}: {}", f.name, x.detail) })),
                r => r?,
            }
        }
        if w.stop.load(SeqCst) {
            return Ok(());
        }
        if w.wake.load(SeqCst) {
            push(e, a, imap)?;
        }
    }
    bodies(e, a, imap, w)
}

fn folders(e: &Engine, a: &Account, imap: &mut Imap) -> Result<()> {
    let remote = imap.folders()?;
    if remote.is_empty() {
        return Ok(());
    }
    let s = e.store();
    let before: Vec<Folder> = s.folders()?.into_iter().filter(|f| f.account_id == a.id && f.remote).collect();
    let mut changed = false;
    let roles = s.kv(&format!("roles:{}", a.id));
    let chosen: HashSet<&str> = roles.as_object().map(|o| o.keys().map(String::as_str).collect()).unwrap_or_default();
    for f in &remote {
        // The user's own choice of a folder for sent mail, junk … wins.
        let role = roles.as_object().and_then(|o| o.iter().find(|(_, p)| p.as_str() == Some(&f.path)).map(|(r, _)| r.as_str())).unwrap_or(if chosen.contains(f.role.as_str()) { "" } else { &f.role });
        if !before.iter().any(|b| b.path == f.path && b.role == role && b.selectable == f.selectable) {
            let id = s.folder_add(a.id, &f.path, &f.name, &f.delim, role, true)?;
            s.db.execute("UPDATE folders SET selectable=?2, remote=1 WHERE id=?1", params![id, f.selectable])?;
            changed = true;
        }
    }
    for b in before.iter().filter(|b| !remote.iter().any(|f| f.path == b.path)) {
        s.db.execute("DELETE FROM messages WHERE folder_id=?1", [b.id])?;
        s.db.execute("DELETE FROM folders WHERE id=?1", [b.id])?;
        changed = true;
    }
    drop(s);
    if changed {
        e.changed("folders");
    }
    Ok(())
}

fn folder(e: &Arc<Engine>, a: &Account, imap: &mut Imap, f: &Folder, deep: bool) -> Result<()> {
    let sel = imap.select(&f.path)?;
    let first = f.synced == 0;
    if f.uid_validity != 0 && f.uid_validity != i64::from(sel.uid_validity) {
        // The server numbers its messages anew: they are found again by their Message-ID.
        e.store().db.execute("UPDATE messages SET uid=NULL WHERE r_folder=?1", [f.id])?;
    }
    let all: HashSet<u32> = if sel.exists == 0 { HashSet::new() } else { imap.search("ALL")?.into_iter().collect() };
    let known: HashMap<u32, i64> = {
        let s = e.store();
        let mut q = s.db.prepare("SELECT uid, id FROM messages WHERE r_folder=?1 AND uid IS NOT NULL")?;
        let rows = q.query_map([f.id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut changed = false;

    // Gone from the server.
    let gone: Vec<i64> = known.iter().filter(|(u, _)| !all.contains(u)).map(|(_, id)| *id).collect();
    if !gone.is_empty() {
        let s = e.store();
        let tx = s.db.unchecked_transaction()?;
        for id in gone {
            changed |= tx.execute("DELETE FROM messages WHERE id=?1 AND NOT EXISTS(SELECT 1 FROM ops WHERE message=?1)", [id])? > 0;
        }
        tx.commit()?;
    }

    // Flags changed elsewhere.
    let mut here: Vec<u32> = known.keys().filter(|u| all.contains(u)).copied().collect();
    here.sort_unstable();
    if !deep && here.len() > 1000 {
        here.drain(..here.len() - 1000);
    }
    if let Some(low) = here.first() {
        let mut flags = Vec::new();
        imap.fetch(&format!("{low}:*"), "UID FLAGS", |m| flags.push(m))?;
        let s = e.store();
        let tx = s.db.unchecked_transaction()?;
        {
            let mut q = tx.prepare("UPDATE messages SET seen=?3, answered=?4, flag=CASE WHEN ?5 THEN 1 WHEN flag=1 THEN 0 ELSE flag END, forwarded=MAX(forwarded, ?6) WHERE r_folder=?1 AND uid=?2 AND (seen<>?3 OR answered<>?4 OR (flag=1)<>?5) AND NOT EXISTS(SELECT 1 FROM ops WHERE message=messages.id)")?;
            for m in &flags {
                changed |= q.execute(params![f.id, m.uid, m.has("\\Seen"), m.has("\\Answered"), m.has("\\Flagged"), m.has("$Forwarded")])? > 0;
            }
        }
        tx.commit()?;
    }

    // New here: the headers now, the text later (at once for mail that has just come in).
    let window: Vec<u32> = if a.sync_days > 0 && !all.is_empty() {
        let since = chrono::Utc::now() - chrono::Duration::days(a.sync_days);
        imap.search(&format!("SINCE {}", since.format("%d-%b-%Y")))?
    } else {
        all.iter().copied().collect()
    };
    let mut new: Vec<u32> = window.into_iter().filter(|u| !known.contains_key(u)).collect();
    new.sort_unstable_by(|x, y| y.cmp(x));
    let mut fresh: Vec<i64> = Vec::new();
    for part in new.chunks(200) {
        let mut got: Vec<Fetched> = Vec::new();
        imap.fetch(&uid_set(part), "UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[HEADER]", |m| got.push(m))?;
        got.sort_by_key(|m| m.uid);
        let s = e.store();
        let tx = s.db.unchecked_transaction()?;
        for m in &got {
            let h = crate::mime::parse_headers(m.body.as_deref().unwrap_or_default());
            let mine: Option<i64> = if h.message_id.is_empty() { None } else { tx.query_row("SELECT id FROM messages WHERE r_folder=?1 AND uid IS NULL AND message_id=?2 LIMIT 1", params![f.id, h.message_id], |r| r.get(0)).optional()? };
            if let Some(id) = mine {
                tx.execute("UPDATE messages SET uid=?2 WHERE id=?1", params![id, m.uid])?;
                continue;
            }
            let flags: Vec<&str> = m.flags.iter().map(String::as_str).filter(|x| !x.eq_ignore_ascii_case("\\Draft") || f.role == "drafts").collect();
            if m.has("\\Deleted") {
                continue;
            }
            let id = s.add(a.id, f.id, Some(m.uid), &h, m.size as i64, m.internal_date, &flags)?;
            if f.role == "sent" {
                for p in h.to.iter().chain(&h.cc) { s.met(p, 1)?; }
            }
            fresh.push(id);
        }
        tx.commit()?;
        drop(s);
        changed = true;
        if first {
            e.changed("mail");
        }
    }
    // Copies waiting for their number that the server turned out not to have.
    changed |= e.store().db.execute("DELETE FROM messages WHERE r_folder=?1 AND uid IS NULL AND NOT EXISTS(SELECT 1 FROM ops WHERE message=messages.id)", [f.id])? > 0;
    e.store().db.execute("UPDATE folders SET uid_validity=?2, synced=?3 WHERE id=?1", params![f.id, sel.uid_validity, now()])?;

    if f.role == "inbox" && !first && !fresh.is_empty() {
        fetch_bodies(e, imap, f, &fresh)?;
        crate::rules::arrived(e, a, &fresh)?;
    }
    if changed {
        e.changed("mail");
    }
    Ok(())
}

fn fetch_bodies(e: &Engine, imap: &mut Imap, f: &Folder, ids: &[i64]) -> Result<()> {
    imap.ensure(&f.path)?;
    let mut uids: HashMap<u32, i64> = HashMap::new();
    for id in ids {
        if let Ok(m) = e.store().message(*id) {
            if let (Some(u), 0, true) = (m.uid, m.body, m.r_folder == Some(f.id)) { uids.insert(u, *id); }
        }
    }
    let list: Vec<u32> = uids.keys().copied().collect();
    for part in list.chunks(20) {
        let mut failed = None;
        imap.fetch(&uid_set(part), "UID BODY.PEEK[]", |m| {
            if let (Some(id), Some(raw)) = (uids.get(&m.uid), m.body) {
                if let Err(x) = e.store().set_raw(*id, &raw) { failed = Some(x); }
            }
        })?;
        if let Some(x) = failed { return Err(x); }
    }
    Ok(())
}

/// Downloads the texts still missing, newest first, so that search and offline reading work.
fn bodies(e: &Engine, a: &Account, imap: &mut Imap, w: &Worker) -> Result<()> {
    const BIG: i64 = 25 << 20;
    let mut skipped: HashSet<i64> = HashSet::new();
    loop {
        if w.stop.load(SeqCst) || w.wake.load(SeqCst) || e.closing() {
            return Ok(());
        }
        let next: Vec<(i64, i64)> = {
            let s = e.store();
            let mut q = s.db.prepare_cached("SELECT id, r_folder FROM messages WHERE account_id=?1 AND body=0 AND uid IS NOT NULL AND size<?2 AND gone=0 ORDER BY date DESC LIMIT 400")?;
            let rows = q.query_map(params![a.id, BIG], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?.into_iter().filter(|r| !skipped.contains(&r.0)).collect()
        };
        let Some(&(_, folder)) = next.first() else { return Ok(()) };
        let ids: Vec<i64> = next.iter().filter(|n| n.1 == folder).take(20).map(|n| n.0).collect();
        let f = e.store().folder(folder)?;
        fetch_bodies(e, imap, &f, &ids)?;
        // One the server does not hand out is not asked for again in this round.
        skipped.extend(&ids);
        e.changed("previews");
    }
}

/// The text of one message, downloaded now if it is not here yet.
pub fn body(e: &Engine, id: i64) -> Result<Vec<u8>> {
    let found = e.store().raw(id)?;
    if let Some(raw) = found {
        return Ok(raw);
    }
    let m = e.store().message(id)?;
    let (Some(uid), Some(folder)) = (m.uid, m.r_folder) else { return Err(Error::new("not-found", "the text of this message")) };
    if e.offline.load(SeqCst) {
        return Err(Error::new("offline", ""));
    }
    let f = e.store().folder(folder)?;
    let a = e.account(m.account_id)?;
    let cached = e.fetchers.lock().unwrap().remove(&a.id);
    let get = |imap: &mut Imap| -> Result<Option<Vec<u8>>> {
        imap.select(&f.path)?;
        let mut raw = None;
        imap.fetch(&uid.to_string(), "UID BODY.PEEK[]", |m| raw = m.body.or(raw.take()))?;
        Ok(raw)
    };
    let (mut imap, raw) = match cached.and_then(|mut i| get(&mut i).ok().map(|r| (i, r))) {
        Some(x) => x,
        None => {
            let mut i = Imap::connect(&a.incoming, a.login_name(), &e.login(&a)?)?;
            let r = get(&mut i)?;
            (i, r)
        }
    };
    let raw = raw.ok_or_else(|| Error::new("not-found", "the message is no longer on the server"))?;
    let _ = imap.noop();
    e.fetchers.lock().unwrap().insert(a.id, imap);
    e.store().set_raw(id, &raw)?;
    e.changed("previews");
    Ok(raw)
}

struct Op {
    id: i64,
    message: i64,
    kind: String,
    data: Value,
    tries: i64,
}

/// Does the waiting work on the server, in order.
pub fn push(e: &Engine, a: &Account, imap: &mut Imap) -> Result<()> {
    let mut after = 0i64;
    loop {
        let ops: Vec<Op> = {
            let s = e.store();
            let mut q = s.db.prepare_cached("SELECT id, COALESCE(message,0), kind, data, tries FROM ops WHERE account_id=?1 AND id>?2 ORDER BY id LIMIT 500")?;
            let rows = q.query_map(params![a.id, after], |r| Ok(Op { id: r.get(0)?, message: r.get(1)?, kind: r.get(2)?, data: serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default(), tries: r.get(4)? }))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let Some(first) = ops.first() else { return Ok(()) };
        // The same thing for many messages of one folder goes to the server as one command.
        let place = |id: i64| e.store().message(id).ok().map(|m| (m.r_folder, m.uid, m.message_id));
        let Some((folder, _, _)) = place(first.message) else {
            e.store().db.execute("DELETE FROM ops WHERE id=?1", [first.id])?;
            continue;
        };
        let mut group: Vec<(&Op, Option<u32>, String)> = Vec::new();
        for op in &ops {
            if op.kind != first.kind || op.data != first.data || (op.kind == "append" && !group.is_empty()) {
                break;
            }
            match place(op.message) {
                Some((f, uid, mid)) if f == folder => group.push((op, uid, mid)),
                _ => break,
            }
        }
        after = group.last().map(|g| g.0.id).unwrap_or(first.id);
        match one(e, imap, first, folder, &group) {
            Ok(()) => {
                let s = e.store();
                for g in &group { s.db.execute("DELETE FROM ops WHERE id=?1", [g.0.id])?; }
            }
            Err(x) if x.code == "server" || x.code == "not-found" => {
                let s = e.store();
                for g in &group {
                    if g.0.tries >= 2 { s.db.execute("DELETE FROM ops WHERE id=?1", [g.0.id])?; } else { s.db.execute("UPDATE ops SET tries=tries+1, error=?2 WHERE id=?1", params![g.0.id, x.to_string()])?; }
                }
                drop(s);
                if first.tries >= 2 {
                    e.bus.send(json!({ "type": "warning", "accountId": a.id, "text": x.detail }));
                }
            }
            Err(x) => return Err(x),
        }
    }
}

fn one(e: &Engine, imap: &mut Imap, op: &Op, folder: Option<i64>, group: &[(&Op, Option<u32>, String)]) -> Result<()> {
    if op.kind == "append" {
        let m = e.store().message(op.message)?;
        let to = e.store().folder(m.folder_id)?;
        let raw = e.store().raw(m.id)?.ok_or_else(|| Error::new("not-found", "text"))?;
        let mut flags = vec![];
        if m.seen { flags.push("\\Seen"); }
        if m.flag == 1 { flags.push("\\Flagged"); }
        if m.answered { flags.push("\\Answered"); }
        if to.role == "drafts" { flags.push("\\Draft"); }
        let uid = imap.append(&to.path, &flags.join(" "), &raw)?;
        e.store().db.execute("UPDATE messages SET r_folder=?2, uid=?3 WHERE id=?1", params![m.id, to.id, uid])?;
        return Ok(());
    }
    let Some(folder) = folder else { return Ok(()) };
    let f = e.store().folder(folder)?;
    imap.ensure(&f.path)?;
    let mut uids: Vec<(i64, u32)> = Vec::new();
    for (o, uid, mid) in group {
        let uid = match uid {
            Some(u) => Some(*u),
            // Moved before the server said its new number: looked up by its Message-ID.
            None if !mid.is_empty() && !mid.contains(['"', '\\', '\r', '\n']) => imap.search(&format!("HEADER Message-ID \"{mid}\""))?.pop(),
            None => None,
        };
        if let Some(u) = uid { uids.push((o.message, u)); }
    }
    let list: Vec<u32> = uids.iter().map(|u| u.1).collect();
    if list.is_empty() {
        return Ok(());
    }
    match op.kind.as_str() {
        "flag" => imap.store(&list, op.data["add"].as_bool().unwrap_or(true), op.data["flag"].as_str().unwrap_or("\\Seen")),
        "delete" => {
            imap.expunge(&list)?;
            let s = e.store();
            for (id, _) in &uids { s.db.execute("DELETE FROM messages WHERE id=?1", [id])?; }
            Ok(())
        }
        "move" => {
            let to = e.store().folder(op.data["to"].as_i64().unwrap_or(0))?;
            let pairs: HashMap<u32, u32> = imap.mv(&list, &to.path)?.into_iter().collect();
            let s = e.store();
            for (id, u) in &uids {
                let new = pairs.get(u);
                s.db.execute("DELETE FROM messages WHERE r_folder=?1 AND uid=?2 AND id<>?3", params![to.id, new, id])?;
                s.db.execute("UPDATE messages SET r_folder=?2, uid=?3 WHERE id=?1", params![id, to.id, new])?;
            }
            Ok(())
        }
        k => Err(Error::new("not-found", format!("operation {k}"))),
    }
}

fn pop(e: &Arc<Engine>, a: &Account) -> Result<()> {
    let mut p = Pop3::connect(&a.incoming, a.login_name(), &e.login(a)?)?;
    let list = p.list()?;
    let seen: HashMap<String, i64> = {
        let s = e.store();
        let mut q = s.db.prepare("SELECT uidl, at FROM popseen WHERE account_id=?1")?;
        let rows = q.query_map([a.id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let inbox = e.store().role_folder(a.id, "inbox").ok_or_else(|| Error::new("not-found", "inbox"))?;
    let first = seen.is_empty();
    let mut fresh = Vec::new();
    for (n, uidl) in &list {
        if w_closing(e) { return Ok(()); }
        let at = match seen.get(uidl) {
            Some(at) => *at,
            None => {
                let raw = p.retrieve(*n)?;
                let s = e.store();
                fresh.push(s.add_raw(a.id, inbox, &raw, now(), &[])?);
                s.db.execute("INSERT OR IGNORE INTO popseen(account_id, uidl, at) VALUES(?1,?2,?3)", params![a.id, uidl, now()])?;
                now()
            }
        };
        if !a.leave_on_server || (a.delete_after_days > 0 && at < now() - a.delete_after_days * 86_400_000) {
            p.delete(*n)?;
        }
    }
    p.quit()?;
    {
        let s = e.store();
        let there: HashSet<&String> = list.iter().map(|l| &l.1).collect();
        for uidl in seen.keys().filter(|u| !there.contains(u)) { s.db.execute("DELETE FROM popseen WHERE account_id=?1 AND uidl=?2", params![a.id, uidl])?; }
        s.db.execute("UPDATE folders SET synced=?2 WHERE id=?1", params![inbox, now()])?;
    }
    if !fresh.is_empty() {
        if !first { crate::rules::arrived(e, a, &fresh)?; }
        e.changed("mail");
    }
    Ok(())
}

fn w_closing(e: &Engine) -> bool {
    e.closing() || e.offline.load(SeqCst)
}
