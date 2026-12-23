//! Sending: every message first goes to the outbox — for a moment so it can be taken back, until
//! its time when it is scheduled, or until the server can be reached.
use crate::engine::Engine;
use crate::error::{err, Error, Result};
use crate::mime::{Outgoing, Person};
use crate::util::now;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};

/// Puts a message into the outbox. `send_at` 0: now. `draft`: the draft it grew from (removed).
/// `answers`: { id, kind: reply | forward }
pub fn submit(e: &Engine, mut m: Outgoing, send_at: i64, draft: i64, answers: Option<&Value>) -> Result<i64> {
    let a = e.account(m.account_id)?;
    if a.kind == "local" || a.outgoing.host.is_empty() && !practice(&a) { return err("no-server", &a.name); }
    if m.from.email.is_empty() { m.from = Person { name: a.display_name.clone(), email: a.email.clone() }; }
    if m.reply_to.is_empty() && a.reply_to.contains('@') { m.reply_to = crate::mime::parse_people(&a.reply_to); }
    expand_groups(e, &mut m)?;
    let mut to: Vec<String> = Vec::new();
    for p in m.to.iter().chain(&m.cc).chain(&m.bcc) {
        let x = p.email.trim();
        let ok = x.split_once('@').is_some_and(|(u, d)| !u.is_empty() && !d.is_empty() && !d.starts_with('.') && !d.ends_with('.')) && !x.contains([' ', ',', ';', '<', '>', '"']) && !x.chars().any(char::is_control);
        if !ok { return err("address", if x.is_empty() { &p.name } else { x }); }
        if !to.iter().any(|t| t.eq_ignore_ascii_case(x)) { to.push(x.to_string()); }
    }
    if to.is_empty() { return err("no-recipient", ""); }
    if m.message_id.is_empty() { m.message_id = crate::mime::new_message_id(&m.from.email); }
    let raw = crate::mime::build(&m, false, now().max(send_at))?;
    let s = e.store();
    let folder = match s.role_folder(a.id, "outbox") { Some(f) => f, None => s.folder_add(a.id, "\u{1}Outbox", "Outbox", "/", "outbox", false)? };
    let id = s.add_raw(a.id, folder, &raw, now(), &["\\Seen"])?;
    s.db.execute("INSERT INTO outbox(message, account_id, send_at, sender, recipients, receipt, draft) VALUES(?1,?2,?3,?4,?5,?6,?7)", params![id, a.id, send_at.max(now()), m.from.email, serde_json::to_string(&to)?, m.delivery_receipt, json!({ "message": m, "answers": answers }).to_string()])?;
    drop(s);
    if draft > 0 { let _ = crate::actions::delete(e, &[draft], true); }
    e.changed("mail");
    Ok(id)
}

/// "Contact list" recipients (address "group:<id>") become their members.
fn expand_groups(e: &Engine, m: &mut Outgoing) -> Result<()> {
    for list in [&mut m.to, &mut m.cc, &mut m.bcc] {
        let mut out: Vec<Person> = Vec::new();
        for p in list.drain(..) {
            match p.email.strip_prefix("group:") {
                Some(id) => {
                    let c = e.store().item(id)?.ok_or_else(|| Error::new("address", &p.name))?;
                    out.extend(serde_json::from_value::<Vec<Person>>(c["members"].clone()).unwrap_or_default());
                }
                None => out.push(p),
            }
        }
        *list = out;
    }
    Ok(())
}

/// Takes a message back out of the outbox: { message, answers } to go on writing.
pub fn take_back(e: &Engine, id: i64) -> Result<Value> {
    let s = e.store();
    let row: Option<String> = s.db.query_row("SELECT draft FROM outbox WHERE message=?1 AND send_at>=0", [id], |r| r.get(0)).optional()?;
    let draft = row.ok_or_else(|| Error::new("already-sent", ""))?;
    s.db.execute("DELETE FROM messages WHERE id=?1", [id])?;
    drop(s);
    e.changed("mail");
    Ok(serde_json::from_str(&draft)?)
}

const FAILED: i64 = i64::MAX / 2;

pub fn retry(e: &Engine, id: i64) -> Result<()> {
    e.store().db.execute("UPDATE outbox SET send_at=?2, error='', tries=0 WHERE message=?1", params![id, now()])?;
    Ok(())
}

pub fn send_due(e: &Engine) {
    loop {
        let next: Option<(i64, i64, String, String, bool, i64, String)> = e.store().db.query_row("SELECT message, account_id, sender, recipients, receipt, tries, draft FROM outbox WHERE send_at>=0 AND send_at<=?1 ORDER BY send_at LIMIT 1", [now()], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?))).optional().ok().flatten();
        let Some((id, account, sender, recipients, receipt, tries, draft)) = next else { return };
        // On its way: from here on it cannot be taken back.
        let _ = e.store().db.execute("UPDATE outbox SET send_at=-1 WHERE message=?1", [id]);
        let to: Vec<String> = serde_json::from_str(&recipients).unwrap_or_default();
        match deliver(e, id, account, &sender, &to, receipt) {
            Ok(()) => {
                let answers = serde_json::from_str::<Value>(&draft).map(|d| d["answers"].clone()).unwrap_or_default();
                if let Some(original) = answers["id"].as_i64() {
                    let _ = crate::actions::update(e, &[original], &if answers["kind"] == "forward" { json!({ "forwarded": true }) } else { json!({ "answered": true }) });
                }
                e.bus.send(json!({ "type": "sent", "id": id }));
            }
            Err(x) => {
                let again = if x.is_network() && tries < 60 { now() + 30_000 * (tries + 1).min(10) } else { FAILED };
                let _ = e.store().db.execute("UPDATE outbox SET send_at=?2, tries=tries+1, error=?3 WHERE message=?1", params![id, again, x.to_string()]);
                if again == FAILED || tries == 0 { e.bus.send(json!({ "type": "sendFailed", "id": id, "error": x.to_string() })); }
            }
        }
        e.changed("mail");
        if e.closing() { return; }
    }
}

/// The sample mailbox: what is sent from it only goes to its Sent folder, never out of this computer.
fn practice(a: &crate::engine::Account) -> bool {
    a.email == crate::demo::EMAIL && a.outgoing.host.is_empty() && a.incoming.host.is_empty()
}

fn deliver(e: &Engine, id: i64, account: i64, sender: &str, to: &[String], receipt: bool) -> Result<()> {
    let a = e.account(account)?;
    let raw = e.store().raw(id)?.ok_or_else(|| Error::new("not-found", "text"))?;
    let practice = practice(&a);
    let login = if !a.smtp_auth || practice { None } else {
        let own = e.vault.get(&e.store(), &format!("smtp:{account}"))?;
        Some(match own { Some(p) if !a.smtp_user.is_empty() => crate::net::Login::Password(p), _ => e.login(&a)? })
    };
    let user = if a.smtp_user.is_empty() { a.login_name() } else { &a.smtp_user };
    if !practice {
        let mut smtp = crate::smtp::Smtp::connect(&a.outgoing, user, login.as_ref())?;
        smtp.send(sender, to, &raw, receipt)?;
        smtp.quit();
    }
    // Sent. Whatever happens now must not send it a second time.
    let sent = crate::actions::role_or_new(e, account, "sent");
    let s = e.store();
    s.db.execute("DELETE FROM outbox WHERE message=?1", [id])?;
    let m = s.message(id)?;
    for p in m.headers.to.iter().chain(&m.headers.cc) { s.met(p, 5)?; }
    match sent {
        Ok(folder) => {
            let f = s.folder(folder)?;
            s.db.execute("UPDATE messages SET folder_id=?2, date=?3 WHERE id=?1", params![id, folder, now()])?;
            if f.remote && a.save_sent { s.queue(account, Some(id), "append", json!({}))?; }
            else if f.remote { s.db.execute("UPDATE messages SET r_folder=?2 WHERE id=?1", params![id, folder])?; }
        }
        // No folder for it now (offline just then): kept on this computer.
        Err(_) => { let f = s.role_folder(1, "archive").unwrap_or(1); s.db.execute("UPDATE messages SET folder_id=?2, account_id=1 WHERE id=?1", params![id, f])?; }
    }
    drop(s);
    if a.save_sent { e.wake(account) } else { e.sync_now(account) }
    Ok(())
}

/// Saves a message being written into the drafts; the older draft goes. Answers the new id.
pub fn save_draft(e: &Engine, mut m: Outgoing, old: i64) -> Result<i64> {
    let a = e.account(m.account_id)?;
    if m.from.email.is_empty() { m.from = Person { name: a.display_name.clone(), email: a.email.clone() }; }
    m.message_id = crate::mime::new_message_id(&m.from.email);
    let raw = crate::mime::build(&m, true, now())?;
    let folder = crate::actions::role_or_new(e, a.id, "drafts")?;
    let s = e.store();
    let id = s.add_raw(a.id, folder, &raw, now(), &["\\Seen", "\\Draft"])?;
    if s.folder(folder)?.remote { s.queue(a.id, Some(id), "append", json!({}))?; }
    drop(s);
    if old > 0 { crate::actions::delete(e, &[old], true)?; }
    e.wake(a.id);
    e.changed("mail");
    Ok(id)
}
