//! What the user does with messages: at once here, and queued for the server.
use crate::engine::Engine;
use crate::error::{err, Error, Result};
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::HashSet;

fn wake(e: &Engine, accounts: &HashSet<i64>) {
    for a in accounts { e.wake(*a); }
    e.changed("mail");
}

/// `changes`: { seen, flag, flagDue, flagReminder, pinned, categories, addCategory, removeCategory, answered, forwarded, snooze, other, importance, note }
pub fn update(e: &Engine, ids: &[i64], changes: &Value) -> Result<()> {
    let mut accounts = HashSet::new();
    let s = e.store();
    let tx = s.db.unchecked_transaction()?;
    for &id in ids {
        let Ok(m) = s.message(id) else { continue };
        let mut server = |flag: &str, add: bool| -> Result<()> {
            if m.r_folder.is_some() { s.queue(m.account_id, Some(id), "flag", json!({ "flag": flag, "add": add }))?; accounts.insert(m.account_id); }
            Ok(())
        };
        for (key, flag, column, now) in [("seen", "\\Seen", "seen", m.seen), ("answered", "\\Answered", "answered", m.answered), ("forwarded", "$Forwarded", "forwarded", m.forwarded)] {
            if let Some(v) = changes[key].as_bool().filter(|v| *v != now) {
                tx.execute(&format!("UPDATE messages SET {column}=?2 WHERE id=?1"), params![id, v])?;
                server(flag, v)?;
            }
        }
        if let Some(v) = changes["flag"].as_i64().filter(|v| *v != m.flag) {
            tx.execute("UPDATE messages SET flag=?2, flag_reminder=CASE WHEN ?2=1 THEN flag_reminder ELSE 0 END WHERE id=?1", params![id, v])?;
            if (v == 1) != (m.flag == 1) { server("\\Flagged", v == 1)?; }
        }
        for (key, column) in [("flagDue", "flag_due"), ("flagReminder", "flag_reminder"), ("snooze", "snooze"), ("importance", "importance")] {
            if let Some(v) = changes[key].as_i64() { tx.execute(&format!("UPDATE messages SET {column}=?2 WHERE id=?1"), params![id, v])?; }
        }
        for key in ["pinned", "other"] {
            if let Some(v) = changes[key].as_bool() { tx.execute(&format!("UPDATE messages SET {key}=?2 WHERE id=?1"), params![id, v])?; }
        }
        if let Some(v) = changes["note"].as_str() { tx.execute("UPDATE messages SET note=?2 WHERE id=?1", params![id, v])?; }
        let mut c = m.categories.clone();
        if let Some(l) = changes["categories"].as_array() { c = l.iter().filter_map(|x| x.as_str().map(String::from)).collect(); }
        if let Some(x) = changes["addCategory"].as_str() { if !c.iter().any(|y| y == x) { c.push(x.into()); } }
        if let Some(x) = changes["removeCategory"].as_str() { c.retain(|y| y != x); }
        if c != m.categories { tx.execute("UPDATE messages SET categories=?2 WHERE id=?1", params![id, serde_json::to_string(&c)?])?; }
    }
    tx.commit()?;
    drop(s);
    wake(e, &accounts);
    Ok(())
}

/// Moves messages; answers where each was, for "undo": [[id, folder]].
pub fn mv(e: &Engine, ids: &[i64], to: i64) -> Result<Vec<(i64, i64)>> {
    let target = e.store().folder(to)?;
    let mut accounts = HashSet::new();
    let mut was = Vec::new();
    // To another account: a copy there, then the original goes. Its text must be here for that.
    for &id in ids {
        let m = match e.store().message(id) { Ok(m) => m, Err(_) => continue };
        if m.folder_id == to { continue; }
        if m.account_id == target.account_id {
            let s = e.store();
            s.db.execute("UPDATE messages SET folder_id=?2, snooze=0 WHERE id=?1", params![id, to])?;
            if m.r_folder.is_some() {
                if target.remote { s.queue(m.account_id, Some(id), "move", json!({ "to": to }))?; } else {
                    // Out of the server's care, into a folder of this computer only.
                    drop(s);
                    crate::sync::body(e, id)?;
                    let s = e.store();
                    let copy = duplicate(&s, id, to, target.account_id)?;
                    remove(&s, id)?;
                    was.push((copy, m.folder_id));
                    accounts.insert(m.account_id);
                    continue;
                }
            } else if target.remote {
                s.db.execute("DELETE FROM ops WHERE message=?1 AND kind='append'", [id])?;
                s.queue(m.account_id, Some(id), "append", json!({}))?;
            }
            accounts.insert(m.account_id);
            was.push((id, m.folder_id));
        } else {
            crate::sync::body(e, id)?;
            let s = e.store();
            let copy = duplicate(&s, id, to, target.account_id)?;
            if target.remote { s.queue(target.account_id, Some(copy), "append", json!({}))?; }
            remove(&s, id)?;
            was.push((copy, m.folder_id));
            accounts.extend([m.account_id, target.account_id]);
        }
    }
    wake(e, &accounts);
    Ok(was)
}

fn duplicate(s: &crate::store::Store, id: i64, to: i64, account: i64) -> Result<i64> {
    let m = s.message(id)?;
    let raw = s.raw(id)?.ok_or_else(|| Error::new("not-found", "text"))?;
    let copy = s.add_raw(account, to, &raw, m.date, &[])?;
    s.db.execute("UPDATE messages SET date=?2, seen=?3, answered=?4, forwarded=?5, flag=?6, flag_due=?7, pinned=?8, categories=?9, note=?10 WHERE id=?1", params![copy, m.date, m.seen, m.answered, m.forwarded, m.flag, m.flag_due, m.pinned, serde_json::to_string(&m.categories)?, m.note])?;
    Ok(copy)
}

fn remove(s: &crate::store::Store, id: i64) -> Result<()> {
    let m = s.message(id)?;
    if m.r_folder.is_some() {
        s.db.execute("UPDATE messages SET gone=1 WHERE id=?1", [id])?;
        s.queue(m.account_id, Some(id), "delete", json!({}))?;
    } else {
        s.db.execute("DELETE FROM ops WHERE message=?1", [id])?;
        s.db.execute("DELETE FROM messages WHERE id=?1", [id])?;
    }
    Ok(())
}

pub fn copy(e: &Engine, ids: &[i64], to: i64) -> Result<()> {
    let target = e.store().folder(to)?;
    for &id in ids {
        crate::sync::body(e, id)?;
        let s = e.store();
        let c = duplicate(&s, id, to, target.account_id)?;
        if target.remote { s.queue(target.account_id, Some(c), "append", json!({}))?; }
    }
    wake(e, &HashSet::from([target.account_id]));
    Ok(())
}

/// Into the deleted items; for good when `forever`, or when they are there already.
pub fn delete(e: &Engine, ids: &[i64], forever: bool) -> Result<Vec<(i64, i64)>> {
    let mut was = Vec::new();
    let mut accounts = HashSet::new();
    for &id in ids {
        let Ok(m) = e.store().message(id) else { continue };
        let role = e.store().folder(m.folder_id)?.role;
        if forever || matches!(role.as_str(), "trash" | "outbox") {
            remove(&e.store(), id)?;
            accounts.insert(m.account_id);
        } else {
            was.extend(mv(e, &[id], role_or_new(e, m.account_id, "trash")?)?);
        }
    }
    wake(e, &accounts);
    Ok(was)
}

/// The account's folder for a role; made when there is none.
pub fn role_or_new(e: &Engine, account: i64, role: &str) -> Result<i64> {
    let found = e.store().role_folder(account, role);
    if let Some(id) = found { return Ok(id); }
    let a = e.account(account)?;
    let name = match role { "trash" => "Trash", "junk" => "Junk", "archive" => "Archive", "sent" => "Sent", "drafts" => "Drafts", r => r };
    if a.kind != "imap" {
        return e.store().folder_add(account, name, name, "/", role, false);
    }
    create_folder(e, account, 0, name)?;
    let s = e.store();
    s.db.execute("UPDATE folders SET role=?3 WHERE account_id=?1 AND name=?2", params![account, name, role])?;
    s.role_folder(account, role).ok_or_else(|| Error::new("not-found", role))
}

pub fn by_role(e: &Engine, ids: &[i64], role: &str) -> Result<Vec<(i64, i64)>> {
    let mut was = Vec::new();
    for &id in ids {
        let Ok(m) = e.store().message(id) else { continue };
        was.extend(mv(e, &[id], role_or_new(e, m.account_id, role)?)?);
    }
    Ok(was)
}

fn online<T>(e: &Engine, account: i64, f: impl FnOnce(&mut crate::imap::Imap) -> Result<T>) -> Result<T> {
    if e.offline.load(std::sync::atomic::Ordering::SeqCst) { return err("offline", ""); }
    let a = e.account(account)?;
    let mut i = crate::imap::Imap::connect(&a.incoming, a.login_name(), &e.login(&a)?)?;
    let r = f(&mut i);
    i.logout();
    r
}

pub fn create_folder(e: &Engine, account: i64, parent: i64, name: &str) -> Result<i64> {
    let name = name.trim();
    if name.is_empty() || name.chars().any(char::is_control) { return err("name", name); }
    let a = e.account(account)?;
    let up = if parent > 0 { Some(e.store().folder(parent)?) } else { None };
    // A prefix the server wants ("INBOX.") is taken from the folders that are there.
    let all = e.store().folders()?;
    let any = all.iter().find(|f| f.account_id == account && f.remote && !f.delim.is_empty());
    let delim = up.as_ref().map(|f| f.delim.clone()).filter(|d| !d.is_empty()).or(any.map(|f| f.delim.clone())).unwrap_or("/".into());
    if name.contains(&delim) { return err("name", name); }
    let shown = match &up { Some(f) => format!("{}{delim}{name}", f.name), None => name.to_string() };
    if all.iter().any(|f| f.account_id == account && f.name.eq_ignore_ascii_case(&shown)) { return err("exists", name); }
    if a.kind != "imap" { let id = e.store().folder_add(account, &shown, &shown, &delim, "", false)?; e.changed("folders"); return Ok(id); }
    let mut path = crate::imap::utf7_encode(&shown);
    online(e, account, |i| match i.create(&path) {
        Err(x) if x.code == "server" && up.is_none() => {
            path = crate::imap::utf7_encode(&format!("INBOX{delim}{name}"));
            i.create(&path)
        }
        r => r,
    })?;
    let id = e.store().folder_add(account, &path, &crate::imap::utf7_decode(&path), &delim, "", true)?;
    e.changed("folders");
    Ok(id)
}

/// A new name, or another place in the tree (`parent` >= 0).
pub fn rename_folder(e: &Engine, id: i64, name: &str, parent: i64) -> Result<()> {
    let f = e.store().folder(id)?;
    if !f.role.is_empty() { return err("protected", &f.name); }
    let delim = if f.delim.is_empty() { "/".to_string() } else { f.delim.clone() };
    let name = name.trim();
    if name.is_empty() || name.contains(&delim) || name.chars().any(char::is_control) { return err("name", name); }
    let base = if parent > 0 {
        let p = e.store().folder(parent)?;
        if p.account_id != f.account_id || p.id == id || p.name.starts_with(&format!("{}{delim}", f.name)) { return err("name", &p.name); }
        format!("{}{delim}", p.name)
    } else if parent == 0 { String::new() } else { f.name.rfind(&delim).map(|i| f.name[..i + delim.len()].to_string()).unwrap_or_default() };
    let new = format!("{base}{name}");
    let path = if f.remote { crate::imap::utf7_encode(&new) } else { new.clone() };
    if f.remote { online(e, f.account_id, |i| i.rename(&f.path, &path))?; }
    let s = e.store();
    let below: Vec<_> = s.folders()?.into_iter().filter(|x| x.account_id == f.account_id && (x.id == id || x.name.starts_with(&format!("{}{delim}", f.name)))).collect();
    for x in below {
        s.db.execute("UPDATE folders SET path=?2, name=?3 WHERE id=?1", params![x.id, format!("{path}{}", &x.path[f.path.len()..]), format!("{new}{}", &x.name[f.name.len()..])])?;
    }
    drop(s);
    e.changed("folders");
    Ok(())
}

/// Removes a folder and what is below it; its mail goes to the deleted items first.
pub fn delete_folder(e: &Engine, id: i64) -> Result<()> {
    let f = e.store().folder(id)?;
    if !f.role.is_empty() { return err("protected", &f.name); }
    let mut below: Vec<_> = e.store().folders()?.into_iter().filter(|x| x.account_id == f.account_id && (x.id == id || (!f.delim.is_empty() && x.name.starts_with(&format!("{}{}", f.name, f.delim))))).collect();
    below.sort_by_key(|x| std::cmp::Reverse(x.name.len()));
    let trash = role_or_new(e, f.account_id, "trash")?;
    if f.remote {
        let to = e.store().folder(trash)?.path;
        online(e, f.account_id, |i| {
            for x in &below {
                if x.selectable {
                    i.select(&x.path)?;
                    let uids = i.search("ALL")?;
                    i.mv(&uids, &to)?;
                    i.select("INBOX")?;
                }
                i.delete(&x.path)?;
            }
            Ok(())
        })?;
    }
    let s = e.store();
    for x in &below {
        if f.remote { s.db.execute("DELETE FROM messages WHERE folder_id=?1", [x.id])?; } else { s.db.execute("UPDATE messages SET folder_id=?2 WHERE folder_id=?1", params![x.id, trash])?; }
        s.db.execute("DELETE FROM folders WHERE id=?1", [x.id])?;
    }
    drop(s);
    e.sync_now(f.account_id);
    e.changed("folders");
    e.changed("mail");
    Ok(())
}

pub fn folder_ids(e: &Engine, folder: i64, only_unread: bool) -> Result<Vec<i64>> {
    let s = e.store();
    let mut q = s.db.prepare(if only_unread { "SELECT id FROM messages WHERE folder_id=?1 AND gone=0 AND seen=0" } else { "SELECT id FROM messages WHERE folder_id=?1 AND gone=0" })?;
    let rows = q.query_map([folder], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}
