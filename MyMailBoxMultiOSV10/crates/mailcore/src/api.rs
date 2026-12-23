//! Everything the page can ask for: `call(engine, method, arguments)`, the same for the desktop
//! program and the web server.
use crate::engine::{Account, Engine};
use crate::error::{err, Error, Result};
use crate::mime::{Outgoing, Person};
use crate::store::Query;
use crate::util::now;
use crate::{actions, discover, ical, mime, oauth, outbox, pim, places, rules, sync, vcard};
use base64::Engine as _;
use rusqlite::params;
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use std::sync::atomic::Ordering::SeqCst;
use std::sync::Arc;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Kinds of items the page may read and write directly.
const KINDS: &[&str] = &["calendar", "book", "contact", "tasklist", "task", "note", "rule", "category", "template", "quickstep", "searchfolder", "sender", "ignored"];

fn take<T: DeserializeOwned>(v: &Value) -> Result<T> {
    serde_json::from_value(v.clone()).map_err(|e| Error::new("data", e))
}
fn ids(a: &Value) -> Result<Vec<i64>> {
    take(&a["ids"])
}
fn text(a: &Value, k: &str) -> String {
    a[k].as_str().unwrap_or("").to_string()
}
fn data(a: &Value) -> Result<Vec<u8>> {
    B64.decode(a["data"].as_str().unwrap_or("")).map_err(|e| Error::new("data", e))
}
fn decode_text(b: &[u8]) -> String {
    match std::str::from_utf8(b) {
        Ok(s) => s.trim_start_matches('\u{feff}').to_string(),
        Err(_) if b.starts_with(&[0xff, 0xfe]) => encoding_rs::UTF_16LE.decode(b).0.into_owned(),
        // Files Korean programs write without saying so.
        Err(_) => encoding_rs::EUC_KR.decode(b).0.into_owned(),
    }
}
fn news_of(kind: &str) -> &'static str {
    match kind { "calendar" => "calendar", "book" | "contact" => "contacts", "tasklist" | "task" => "tasks", "note" => "notes", _ => "lists" }
}

pub fn call(e: &Arc<Engine>, method: &str, a: &Value) -> Result<Value> {
    Ok(match method {
        "version" => json!(VERSION),
        "state" => {
            let all: Vec<Value> = { let status = e.status.lock().unwrap().clone(); e.accounts()?.into_iter().map(|x| { let id = x.id; let mut v = serde_json::to_value(x).unwrap_or_default(); v["status"] = status.get(&id).cloned().unwrap_or(Value::Null); v }).collect() };
            let s = e.store();
            json!({ "accounts": all, "folders": s.folders()?, "categories": s.items("category", "")?, "settings": s.kv("settings"), "away": s.kv("away"), "offline": e.offline.load(SeqCst), "zone": crate::util::local_zone(), "vaultInSystem": e.vault.in_system, "news": e.bus.last() })
        }
        "folders" => json!(e.store().folders()?),
        "news" => { let (n, l) = e.bus.after(a["since"].as_u64().unwrap_or(0), std::time::Duration::from_millis(a["wait"].as_u64().unwrap_or(0).min(25_000))); json!({ "last": n, "news": l }) }
        "setSettings" => {
            let s = e.store();
            let mut v = s.kv("settings");
            if !v.is_object() { v = json!({}); }
            for (k, x) in a["settings"].as_object().into_iter().flatten() { v[k] = x.clone(); }
            s.set_kv("settings", &v)?;
            v
        }
        "setAway" => { e.store().set_kv("away", &a["away"])?; if a["away"]["enabled"] != true { e.store().db.execute("DELETE FROM replied", [])?; } e.changed("accounts"); Value::Null }
        "setOffline" => { let on = a["offline"] == true; e.offline.store(on, SeqCst); e.store().set_kv("offline", &json!(on))?; if !on { e.sync_now(0); } e.changed("accounts"); Value::Null }

        // ── accounts
        "presets" => discover::presets(),
        "lookup" => discover::lookup(&text(a, "email"), a["online"] != false),
        "testAccount" => test_account(e, take(&a["account"])?, &a["secrets"])?,
        "saveAccount" => json!(e.save_account(take(&a["account"])?, &a["secrets"])?),
        "deleteAccount" => { e.delete_account(a["id"].as_i64().unwrap_or(0))?; Value::Null }
        "orderAccounts" => { let l = ids(a)?; let s = e.store(); for (i, id) in l.iter().enumerate() { s.db.execute("UPDATE accounts SET position=?2 WHERE id=?1 AND id<>1", params![id, i as i64])?; } drop(s); e.changed("accounts"); Value::Null }
        "syncNow" => { e.sync_now(a["accountId"].as_i64().unwrap_or(0)); if a["accountId"].as_i64().unwrap_or(0) == 0 { let me = e.clone(); std::thread::spawn(move || { let _ = pim::sync_all(&me, true); }); } Value::Null }
        "signInBegin" => sign_in(e, a)?,
        "signInState" => { let l = e.sign_ins.lock().unwrap(); match l.get(&text(a, "id")).map(|p| &p.1) { None => json!({ "state": "unknown" }), Some(None) => json!({ "state": "waiting" }), Some(Some(Ok(_))) => json!({ "state": "done" }), Some(Some(Err(x))) => json!({ "state": "failed", "error": x.to_string() }) } }
        "signInFinish" => { finish_sign_in(e, &text(a, "id"), &text(a, "address"))?; Value::Null }

        // ── folders
        "createFolder" => json!(actions::create_folder(e, a["accountId"].as_i64().unwrap_or(1), a["parent"].as_i64().unwrap_or(0), &text(a, "name"))?),
        "renameFolder" => { actions::rename_folder(e, a["id"].as_i64().unwrap_or(0), &text(a, "name"), a["parent"].as_i64().unwrap_or(-1))?; Value::Null }
        "deleteFolder" => { actions::delete_folder(e, a["id"].as_i64().unwrap_or(0))?; Value::Null }
        "favoriteFolder" => { e.store().db.execute("UPDATE folders SET favorite=?2 WHERE id=?1", params![a["id"].as_i64(), a["favorite"] == true])?; e.changed("folders"); Value::Null }
        "setFolderRole" => {
            let s = e.store();
            let f = s.folder(a["id"].as_i64().unwrap_or(0))?;
            let role = text(a, "role");
            if !["sent", "drafts", "trash", "junk", "archive", ""].contains(&role.as_str()) || f.role == "inbox" { return err("data", role); }
            let key = format!("roles:{}", f.account_id);
            let mut v = s.kv(&key);
            if !v.is_object() { v = json!({}); }
            if role.is_empty() { if let Some(o) = v.as_object_mut() { o.retain(|_, p| p.as_str() != Some(&f.path)); } } else { v[&role] = f.path.clone().into(); s.db.execute("UPDATE folders SET role='' WHERE account_id=?1 AND role=?2", params![f.account_id, role])?; }
            s.set_kv(&key, &v)?;
            s.db.execute("UPDATE folders SET role=?2 WHERE id=?1", params![f.id, role])?;
            drop(s);
            e.changed("folders");
            Value::Null
        }
        "emptyFolder" => { let l = actions::folder_ids(e, a["id"].as_i64().unwrap_or(0), false)?; let forever = matches!(e.store().folder(a["id"].as_i64().unwrap_or(0))?.role.as_str(), "trash" | "junk"); json!(actions::delete(e, &l, forever)?) }
        "readFolder" => { let l = actions::folder_ids(e, a["id"].as_i64().unwrap_or(0), true)?; actions::update(e, &l, &json!({ "seen": true }))?; json!(l) }

        // ── messages
        "messages" => { let q: Query = take(a)?; let mine = e.my_addresses(); let (l, total) = e.store().list(&q, &mine)?; json!({ "messages": l, "total": total }) }
        "message" => message(e, a["id"].as_i64().unwrap_or(0), a["images"] == true)?,
        "source" => { let raw = sync::body(e, a["id"].as_i64().unwrap_or(0))?; json!(String::from_utf8_lossy(&raw[..raw.len().min(3 << 20)])) }
        "attachment" => { let raw = sync::body(e, a["id"].as_i64().unwrap_or(0))?; let (i, b) = mime::attachment(&raw, a["index"].as_u64().unwrap_or(0) as usize)?; json!({ "name": i.name, "mime": i.mime, "data": B64.encode(b) }) }
        "openAttached" => { let raw = sync::body(e, a["id"].as_i64().unwrap_or(0))?; let (_, b) = mime::attachment(&raw, a["index"].as_u64().unwrap_or(0) as usize)?; view(e, &b, a["images"] == true, "") }
        "update" => { actions::update(e, &ids(a)?, &a["changes"])?; Value::Null }
        "move" => json!(actions::mv(e, &ids(a)?, a["to"].as_i64().unwrap_or(0))?),
        // "Undo": every message back to its own folder.
        "moveBack" => { let l: Vec<(i64, i64)> = take(&a["was"])?; for (id, to) in l { actions::mv(e, &[id], to)?; } Value::Null }
        "copy" => { actions::copy(e, &ids(a)?, a["to"].as_i64().unwrap_or(0))?; Value::Null }
        "delete" => json!(actions::delete(e, &ids(a)?, a["forever"] == true)?),
        "archive" => json!(actions::by_role(e, &ids(a)?, "archive")?),
        "junk" => {
            let l = ids(a)?;
            let junk = a["junk"] != false;
            for id in &l { if sync::body(e, *id).is_ok() { rules::learn(e, *id, junk)?; } }
            if junk { learn_good(e, l.len())?; }
            json!(actions::by_role(e, &l, if junk { "junk" } else { "inbox" })?)
        }
        "ignore" => { let m = e.store().message(a["id"].as_i64().unwrap_or(0))?; e.store().put_item("ignored", &json!({ "thread": m.thread, "subject": m.subject }), false)?; let l = thread_ids(e, &m.thread, &["sent", "drafts", "trash", "outbox"])?; json!(actions::by_role(e, &l, "trash")?) }
        "sweep" => {
            // Everything from one sender in a folder: all, all but the newest, or older than n days.
            let m = e.store().message(a["id"].as_i64().unwrap_or(0))?;
            let mode = text(a, "mode");
            let mut l: Vec<i64> = { let s = e.store(); let mut q = s.db.prepare("SELECT id FROM messages WHERE folder_id=?1 AND from_email=?2 AND gone=0 AND date<?3 ORDER BY date DESC")?; let r = q.query_map(params![m.folder_id, m.from_email, if mode == "old" { now() - a["days"].as_i64().unwrap_or(10) * 86_400_000 } else { i64::MAX }], |r| r.get(0))?; r.collect::<rusqlite::Result<_>>()? };
            if mode == "latest" && !l.is_empty() { l.remove(0); }
            json!(if a["to"].as_i64().unwrap_or(0) > 0 { actions::mv(e, &l, a["to"].as_i64().unwrap_or(0))? } else { actions::delete(e, &l, false)? })
        }
        "cleanUp" => {
            // Messages whose whole text is quoted in a later one of the same conversation.
            let m = e.store().message(a["id"].as_i64().unwrap_or(0))?;
            let all = thread_ids(e, &m.thread, &["drafts", "trash", "junk", "outbox", "sent"])?;
            let mut keep: Vec<String> = Vec::new();
            let mut gone = Vec::new();
            for id in all {
                let x = e.store().message(id)?;
                let Some(raw) = e.store().raw(id)? else { continue };
                let p = mime::parse(&raw);
                let flat: String = if p.text.trim().is_empty() { mime::html_to_text(&p.html) } else { p.text }.chars().filter(|c| c.is_alphanumeric()).collect();
                if flat.len() > 20 && x.attachments == 0 && x.flag == 0 && keep.iter().any(|k| k.contains(&flat)) { gone.push(id); } else { keep.push(flat); }
            }
            json!(actions::delete(e, &gone, false)?)
        }
        "runRules" => {
            let folder = e.store().folder(a["folderId"].as_i64().unwrap_or(0))?;
            let account = e.account(folder.account_id)?;
            let list = e.store().items("rule", "")?.into_iter().filter(|r| a["ruleIds"].as_array().is_none_or(|l| l.contains(&r["id"]))).collect::<Vec<_>>();
            let mut n = 0;
            for id in actions::folder_ids(e, folder.id, false)? {
                let m = e.store().message(id)?;
                let Ok(raw) = sync::body(e, id) else { continue };
                let p = mime::parse(&raw);
                let mine = e.my_addresses();
                if list.iter().any(|r| rules::matches(r, &account, &m, &p, &mine)) { rules::apply(e, &account, &m, &p, &list)?; n += 1; }
            }
            json!(n)
        }
        "unsubscribe" => {
            let m = e.store().message(a["id"].as_i64().unwrap_or(0))?;
            let links: Vec<String> = m.headers.unsubscribe.split(',').map(|x| x.trim().trim_matches(['<', '>']).to_string()).collect();
            if let Some(to) = links.iter().find_map(|l| l.strip_prefix("mailto:")) {
                let (address, query) = to.split_once('?').unwrap_or((to, ""));
                let subject = query.split('&').find_map(|q| q.strip_prefix("subject=")).map(crate::web::decode).unwrap_or("unsubscribe".into());
                e.send_own(m.account_id, Outgoing { to: vec![Person { name: String::new(), email: crate::web::decode(address) }], subject, html: "unsubscribe".into(), importance: 1, ..Default::default() })?;
                json!({ "done": true })
            } else { json!({ "done": false, "url": links.iter().find(|l| l.starts_with("https://") || l.starts_with("http://")) }) }
        }
        "readReceipt" => {
            // Asked for by the sender, sent only when the user says so (`send: false`: not this time, nor again).
            let m = e.store().message(a["id"].as_i64().unwrap_or(0))?;
            {
                let s = e.store();
                let mut done: Vec<String> = serde_json::from_value(s.kv("receipts")).unwrap_or_default();
                if done.contains(&m.message_id) { return Ok(Value::Null); }
                done.push(m.message_id.clone());
                if done.len() > 3000 { done.drain(..1000); }
                s.set_kv("receipts", &json!(done))?;
            }
            if a["send"] == false { return Ok(Value::Null); }
            let ko = e.settings()["language"] != "en";
            if !m.headers.receipt_to.contains('@') { return err("data", "receipt"); }
            e.send_own(m.account_id, Outgoing { to: vec![Person { name: String::new(), email: m.headers.receipt_to.clone() }], subject: format!("{} {}", if ko { "읽음:" } else { "Read:" }, m.subject), html: format!("<p>{}</p>", if ko { "보내신 메일을 읽었습니다." } else { "Your message was read." }), importance: 1, auto_reply: true, in_reply_to: m.message_id.clone(), references: vec![m.message_id], ..Default::default() })?;
            Value::Null
        }

        // ── writing
        "reply" => prepare(e, a["id"].as_i64().unwrap_or(0), &text(a, "kind"))?,
        "send" => json!(outbox::submit(e, take(&a["message"])?, a["sendAt"].as_i64().unwrap_or(0), a["draftId"].as_i64().unwrap_or(0), a["answers"].is_object().then_some(&a["answers"]))?),
        "saveDraft" => json!(outbox::save_draft(e, take(&a["message"])?, a["draftId"].as_i64().unwrap_or(0))?),
        "takeBack" => outbox::take_back(e, a["id"].as_i64().unwrap_or(0))?,
        "retrySend" => { outbox::retry(e, a["id"].as_i64().unwrap_or(0))?; e.changed("mail"); Value::Null }
        "suggest" => suggest(e, &text(a, "text"))?,

        // ── import and export
        "exportMessages" => {
            let l = ids(a)?;
            if text(a, "format") == "mbox" { let mut all = Vec::new(); for id in &l { let m = e.store().message(*id)?; all.push((m.from_email, m.date, sync::body(e, *id)?)); } json!({ "name": "mail.mbox", "data": B64.encode(mime::to_mbox(&all)) }) }
            else { let m = e.store().message(*l.first().ok_or_else(|| Error::new("data", "ids"))?)?; json!({ "name": format!("{}.eml", mime::safe_name(if m.subject.is_empty() { "message" } else { &m.subject })), "data": B64.encode(sync::body(e, m.id)?) }) }
        }
        "folderIds" => json!(actions::folder_ids(e, a["id"].as_i64().unwrap_or(0), false)?),
        "importFile" => import_file(e, a)?,
        "exportItems" => {
            let parent = text(a, "parent");
            match text(a, "format").as_str() {
                "ics" => { let l: Vec<_> = pim::events(e)?.into_iter().filter(|v| (parent.is_empty() || v.calendar_id == parent) && (a["id"].is_null() || a["id"] == v.id.as_str())).collect(); json!({ "name": "calendar.ics", "data": B64.encode(ical::write(&l, "", "")) }) }
                f => { let l: Vec<vcard::Contact> = e.store().items("contact", &parent)?.into_iter().filter(|c| a["id"].is_null() || a["id"] == c["id"]).filter_map(|c| serde_json::from_value(c).ok()).collect(); if f == "csv" { json!({ "name": "contacts.csv", "data": B64.encode(vcard::to_csv(&l)) }) } else { json!({ "name": "contacts.vcf", "data": B64.encode(vcard::write(&l)) }) } }
            }
        }

        // ── calendar, contacts, tasks, notes and the lists
        "items" => { let k = text(a, "kind"); if !KINDS.contains(&k.as_str()) { return err("data", k); } json!(e.store().items(&k, &text(a, "parent"))?) }
        "item" => json!(e.store().item(&text(a, "id"))?),
        "putItem" => {
            let k = text(a, "kind");
            if !KINDS.contains(&k.as_str()) { return err("data", k); }
            let mut item = a["item"].clone();
            let mut dirty = false;
            if k == "contact" {
                if item["parent"].as_str().unwrap_or("").is_empty() { item["parent"] = "contacts".into(); }
                if item["uid"].as_str().unwrap_or("").is_empty() { item["uid"] = crate::util::random_id().into(); }
                dirty = e.store().item(item["parent"].as_str().unwrap_or(""))?.is_some_and(|b| b["source"]["kind"] == "carddav");
            }
            let id = e.store().put_item(&k, &item, dirty)?;
            e.changed(news_of(&k));
            json!(id)
        }
        "deleteItem" => {
            let id = text(a, "id");
            if ["calendar", "contacts", "tasks"].contains(&id.as_str()) { return err("protected", ""); }
            let s = e.store();
            let kind: String = s.db.query_row("SELECT kind FROM items WHERE id=?1", [&id], |r| r.get(0)).map_err(|_| Error::new("not-found", &id))?;
            if ["calendar", "book", "tasklist"].contains(&kind.as_str()) { s.db.execute("DELETE FROM items WHERE parent=?1", [&id])?; e.vault.set(&s, &format!("dav:{id}"), "")?; }
            s.delete_item(&id)?;
            drop(s);
            e.changed(news_of(&kind));
            Value::Null
        }
        "events" => json!(pim::occurrences(e, a["from"].as_i64().unwrap_or(0), a["to"].as_i64().unwrap_or(0), a["all"] == true)?),
        "event" => json!(pim::events(e)?.into_iter().find(|v| a["id"] == v.id.as_str())),
        "saveEvent" => json!(pim::save_event(e, take(&a["event"])?, &text(a, "scope"), &text(a, "key"), a["invite"] == true, a["accountId"].as_i64().unwrap_or(0))?),
        "deleteEvent" => { pim::delete_event(e, &text(a, "id"), &text(a, "scope"), &text(a, "key"), a["tell"] == true, a["accountId"].as_i64().unwrap_or(0))?; Value::Null }
        "respond" => { let id = a["id"].as_i64().unwrap_or(0); let m = e.store().message(id)?; let p = mime::parse(&sync::body(e, id)?); pim::respond(e, &p, &text(a, "status"), &text(a, "comment"), a["send"] != false, m.account_id)?; Value::Null }
        "connectDav" => { let l = if a["chosen"].is_array() { Some(take(&a["chosen"])?) } else { None }; pim::connect_dav(e, &text(a, "url"), &text(a, "user"), &text(a, "password"), a["contacts"] == true, l)? }
        "places" => places::search(e, &text(a, "text"), a["language"] != "en", a["typing"] == true)?,
        "mapTile" => { let n = |k: &str| a[k].as_u64().unwrap_or(u64::MAX); json!(places::tile(e, n("z"), n("x"), n("y"))?) }
        "refreshCollections" => { pim::sync_all(e, true)?; Value::Null }
        "finishTask" => { pim::finish_task(e, &text(a, "id"), a["done"] != false)?; Value::Null }
        "reminders" => json!(pim::reminders(e)?),
        "snoozeReminders" => { pim::snooze_reminder(e, &take::<Vec<String>>(&a["keys"])?, a["minutes"].as_i64().unwrap_or(0))?; Value::Null }
        "demo" => { crate::demo::fill(e, a["language"] != "en")?; Value::Null }
        m => return err("unknown", m),
    })
}

fn thread_ids(e: &Engine, thread: &str, without: &[&str]) -> Result<Vec<i64>> {
    let s = e.store();
    let mut q = s.db.prepare("SELECT m.id, f.role FROM messages m JOIN folders f ON f.id=m.folder_id WHERE m.thread=?1 AND m.gone=0 ORDER BY m.date DESC")?;
    let rows = q.query_map([thread], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows.into_iter().filter(|r| !without.contains(&r.1.as_str())).map(|r| r.0).collect())
}

/// The filter has to know good mail too: some the user has read and kept.
fn learn_good(e: &Engine, n: usize) -> Result<()> {
    let l: Vec<i64> = { let s = e.store(); let mut q = s.db.prepare("SELECT m.id FROM messages m JOIN folders f ON f.id=m.folder_id WHERE f.role IN ('inbox','archive','') AND m.seen=1 AND m.body=1 ORDER BY RANDOM() LIMIT ?1")?; let r = q.query_map([n.min(20) as i64 * 2], |r| r.get(0))?; r.collect::<rusqlite::Result<_>>()? };
    for id in l { rules::learn(e, id, false)?; }
    Ok(())
}

fn test_account(e: &Engine, a: Account, secrets: &Value) -> Result<Value> {
    let saved = |key: &str| -> Result<Option<String>> { if a.id > 0 { e.vault.get(&e.store(), &format!("{key}:{}", a.id)) } else { Ok(None) } };
    let login = if a.auth == "oauth" {
        let l = e.sign_ins.lock().unwrap();
        match l.get(secrets["signIn"].as_str().unwrap_or("")).and_then(|p| p.1.as_ref()) { Some(Ok(t)) => Ok(crate::net::Login::Token(t.access.clone())), _ if a.id > 0 => { drop(l); e.login(&a) } _ => err("no-password", &a.email) }
    } else { match secrets["password"].as_str().filter(|p| !p.is_empty()).map(String::from) { Some(p) => Ok(p), None => saved("password")?.ok_or_else(|| Error::new("no-password", &a.email)) }.map(crate::net::Login::Password) };
    let show = |r: Result<()>| match r { Ok(()) => json!({ "ok": true }), Err(x) => json!({ "ok": false, "error": x.to_string() }) };
    let incoming = login.clone().and_then(|l| if a.kind == "pop3" { crate::pop3::Pop3::connect(&a.incoming, a.login_name(), &l)?.quit() } else { crate::imap::Imap::connect(&a.incoming, a.login_name(), &l).map(|mut i| i.logout()) });
    let outgoing = (|| {
        let own = secrets["smtpPassword"].as_str().filter(|p| !p.is_empty()).map(String::from).or(saved("smtp")?);
        let l = if !a.smtp_auth { None } else if a.smtp_user.is_empty() { Some(login.clone()?) } else { Some(own.map(crate::net::Login::Password).map(Ok).unwrap_or_else(|| login.clone())?) };
        crate::smtp::Smtp::connect(&a.outgoing, if a.smtp_user.is_empty() { a.login_name() } else { &a.smtp_user }, l.as_ref()).map(|s| s.quit())
    })();
    Ok(json!({ "incoming": show(incoming), "outgoing": show(outgoing) }))
}

/// Starts a sign-in at the provider's page. A small server on this computer waits for the answer.
fn sign_in(e: &Arc<Engine>, a: &Value) -> Result<Value> {
    let client: oauth::Client = take(&a["client"])?;
    let port = std::net::TcpListener::bind("127.0.0.1:0")?;
    let redirect = format!("http://127.0.0.1:{}/", port.local_addr()?.port());
    let (url, pending) = oauth::begin(&client, &redirect, &text(a, "email"))?;
    let id = pending.state.clone();
    e.sign_ins.lock().unwrap().insert(id.clone(), (pending, None));
    port.set_nonblocking(true)?;
    let (me, key) = (Arc::downgrade(e), id.clone());
    std::thread::spawn(move || {
        use std::io::{Read, Write};
        let end = std::time::Instant::now() + std::time::Duration::from_secs(600);
        while std::time::Instant::now() < end {
            let Some(e) = me.upgrade() else { return };
            if e.closing() || !e.sign_ins.lock().unwrap().get(&key).is_some_and(|p| p.1.is_none()) { return; }
            if let Ok((mut c, _)) = port.accept() {
                let _ = c.set_nonblocking(false);
                let _ = c.set_read_timeout(Some(std::time::Duration::from_secs(5)));
                let mut b = [0u8; 8192];
                let n = c.read(&mut b).unwrap_or(0);
                let line = String::from_utf8_lossy(&b[..n]).lines().next().unwrap_or("").to_string();
                let path = line.split(' ').nth(1).unwrap_or("").to_string();
                let ours = path.contains("state=");
                if ours { let _ = finish_sign_in(&e, &key, &path); }
                let ok = e.sign_ins.lock().unwrap().get(&key).is_some_and(|p| matches!(p.1, Some(Ok(_))));
                let page = format!("<!doctype html><meta charset=utf-8><title>MyMailBox</title><body style='font:18px system-ui;display:grid;place-items:center;height:90vh'><p>{}</p>", if ok { "로그인되었습니다. 이 창을 닫고 MyMailBox로 돌아가세요.<br>Signed in. You can close this window." } else { "로그인하지 못했습니다. MyMailBox를 확인하세요.<br>Sign-in failed. See MyMailBox." });
                let _ = c.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len()).as_bytes());
                if ours { return; }
            }
            drop(e);
            std::thread::sleep(std::time::Duration::from_millis(200));
        }
    });
    Ok(json!({ "id": id, "url": url }))
}

fn finish_sign_in(e: &Engine, id: &str, address: &str) -> Result<()> {
    let pending = e.sign_ins.lock().unwrap().get(id).map(|p| p.0.clone()).ok_or_else(|| Error::new("oauth", "expired"))?;
    let r = oauth::finish(&pending, address);
    let out = r.clone().map(|_| ());
    if let Some(p) = e.sign_ins.lock().unwrap().get_mut(id) { p.1 = Some(r); }
    out
}

/// A message to read: cleaned HTML with its pictures in place, and what surrounds it.
fn message(e: &Engine, id: i64, images: bool) -> Result<Value> {
    let raw = sync::body(e, id)?;
    let m = e.store().message(id)?;
    let trusted = images || e.settings()["images"] == "always" || e.store().items("sender", "")?.iter().any(|s| s["images"] == true && rules::matches_sender(s["email"].as_str().unwrap_or(""), &m.from_email));
    let mut v = view(e, &raw, trusted, &m.from_email);
    v["receiptDone"] = json!(e.store().kv("receipts").as_array().is_some_and(|l| l.iter().any(|x| x == m.message_id.as_str())));
    v["message"] = json!(m);
    v["invitation"] = pim::invitation(e, &mime::parse(&raw))?;
    Ok(v)
}

fn view(e: &Engine, raw: &[u8], images: bool, _from: &str) -> Value {
    let p = mime::parse(raw);
    let mut html = if p.html.trim().is_empty() { mime::text_to_html(&p.text) } else { mime::sanitize(&p.html, true) };
    for x in p.attachments.iter().filter(|x| x.inline && x.mime.starts_with("image/") && x.mime != "image/svg+xml") {
        if let Ok((_, b)) = mime::attachment(raw, x.index) { html = html.replace(&format!("cid:{}", x.cid), &format!("data:{};base64,{}", x.mime, B64.encode(b))); }
    }
    let lower = html.to_lowercase();
    let remote = ["src=\"http", "background=\"http", "url(http", "url('http", "url(&quot;http", "url(\"http", "src=\"//"].iter().any(|k| lower.contains(k));
    let known = e.store().items("contact", "").unwrap_or_default().iter().any(|c| c["emails"].as_array().is_some_and(|l| l.iter().any(|x| x["value"].as_str().is_some_and(|v| v.eq_ignore_ascii_case(&p.headers.from.email)))));
    json!({ "headers": p.headers, "html": html, "text": p.text, "attachments": p.attachments, "remoteImages": remote, "imagesShown": images, "known": known, "auth": auth_results(raw) })
}

/// What the receiving server found out about the sender: "" | pass | fail
fn auth_results(raw: &[u8]) -> &'static str {
    let h = mime::header_map(raw);
    let Some(r) = h.iter().find(|(k, _)| k.eq_ignore_ascii_case("Authentication-Results")).map(|(_, v)| v.to_lowercase()) else { return "" };
    if r.contains("dmarc=fail") || (r.contains("spf=fail") && !r.contains("dkim=pass")) { "fail" } else if r.contains("dmarc=pass") || r.contains("dkim=pass") { "pass" } else { "" }
}

/// The start of an answer. kind: reply, replyAll, forward, attach (forward as attachment), edit (a draft), again (send again)
fn prepare(e: &Engine, id: i64, kind: &str) -> Result<Value> {
    let raw = sync::body(e, id)?;
    let m = e.store().message(id)?;
    let p = mime::parse(&raw);
    let h = &p.headers;
    let mine = e.my_addresses();
    let is_me = |x: &Person| mine.contains(&x.email.to_lowercase());
    let html = if p.html.trim().is_empty() { mime::text_to_html(&p.text) } else { mime::sanitize(&p.html, false) };
    let file = |only_inline: bool| -> Vec<mime::OutAttachment> { p.attachments.iter().filter(|x| !only_inline || x.inline).filter(|x| x.mime != "text/calendar").filter_map(|x| mime::attachment(&raw, x.index).ok()).map(|(i, b)| mime::OutAttachment { name: i.name, mime: i.mime, data: B64.encode(b), cid: if i.inline { i.cid } else { String::new() } }).collect() };
    let a = e.account(m.account_id)?;
    // Answer from the address the message came to.
    let me = h.to.iter().chain(&h.cc).find(|x| is_me(x)).cloned();
    let from = a.aliases.iter().find(|x| me.as_ref().is_some_and(|m| m.email.eq_ignore_ascii_case(&x.email))).cloned().unwrap_or(Person { name: a.display_name.clone(), email: a.email.clone() });
    let mut out = Outgoing { account_id: m.account_id, from, importance: 1, ..Default::default() };
    if kind == "edit" || kind == "again" {
        out = Outgoing { to: h.to.clone(), cc: h.cc.clone(), bcc: h.bcc.clone(), subject: h.subject.clone(), html, importance: h.importance, sensitivity: h.sensitivity.clone(), in_reply_to: h.in_reply_to.clone(), references: h.references.clone(), attachments: file(false), read_receipt: !h.receipt_to.is_empty(), ..out };
        if is_me(&h.from) { out.from = h.from.clone(); }
        return Ok(json!({ "message": out, "draftId": if kind == "edit" { id } else { 0 } }));
    }
    let bare = strip_prefix(&h.subject);
    let quote = json!({ "from": h.from, "date": m.date, "to": h.to, "cc": h.cc, "subject": h.subject });
    if kind == "forward" || kind == "attach" {
        out.subject = format!("FW: {bare}");
        if kind == "attach" { out.attachments = vec![mime::OutAttachment { name: format!("{}.eml", mime::safe_name(if bare.is_empty() { "message" } else { bare })), mime: "message/rfc822".into(), data: B64.encode(&raw), cid: String::new() }]; return Ok(json!({ "message": out, "answers": { "id": id, "kind": "forward" } })); }
        out.attachments = file(false);
        return Ok(json!({ "message": out, "quoted": html, "quote": quote, "answers": { "id": id, "kind": "forward" } }));
    }
    let back = if is_me(&h.from) && !h.to.is_empty() { h.to.clone() } else if !h.reply_to.is_empty() { h.reply_to.clone() } else { vec![h.from.clone()] };
    if kind == "replyAll" {
        let has = |l: &[Person], x: &Person| l.iter().any(|y| y.email.eq_ignore_ascii_case(&x.email));
        out.to = back;
        for x in &h.to { if !is_me(x) && !has(&out.to, x) { out.to.push(x.clone()); } }
        for x in &h.cc { if !is_me(x) && !has(&out.to, x) && !has(&out.cc, x) { out.cc.push(x.clone()); } }
    } else { out.to = back; }
    out.subject = format!("RE: {bare}");
    out.in_reply_to = h.message_id.clone();
    out.references = h.references.iter().cloned().chain([h.message_id.clone()]).filter(|r| !r.is_empty()).collect();
    if out.references.len() > 30 { let tail = out.references.split_off(out.references.len() - 29); out.references.truncate(1); out.references.extend(tail); }
    out.attachments = file(true);
    Ok(json!({ "message": out, "quoted": html, "quote": quote, "answers": { "id": id, "kind": "reply" } }))
}

pub fn strip_prefix(s: &str) -> &str {
    let mut s = s.trim();
    loop {
        let l = s.to_lowercase();
        let Some(p) = ["re:", "fw:", "fwd:", "답장:", "전달:", "회신:", "re :"].iter().find(|p| l.starts_with(*p)) else { return s };
        s = s.get(p.len()..).unwrap_or("").trim_start();
    }
}

fn suggest(e: &Engine, q: &str) -> Result<Value> {
    let q = q.trim().to_lowercase();
    if q.is_empty() { return Ok(json!([])); }
    let mut out: Vec<(i64, Value)> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let s = e.store();
    for c in s.items("contact", "")? {
        let name = c["name"].as_str().unwrap_or("");
        let hit = |x: &Value| x.as_str().is_some_and(|v| v.to_lowercase().contains(&q));
        if c["group"] == true { if hit(&c["name"]) { out.push((900, json!({ "name": name, "email": format!("group:{}", c["id"].as_str().unwrap_or("")), "group": true, "count": c["members"].as_array().map(Vec::len) }))); } continue; }
        for m in c["emails"].as_array().into_iter().flatten() {
            if (hit(&c["name"]) || hit(&c["company"]) || hit(&c["nickname"]) || hit(&m["value"])) && seen.insert(m["value"].as_str().unwrap_or("").to_lowercase()) { out.push((if c["favorite"] == true { 1000 } else { 800 }, json!({ "name": name, "email": m["value"], "company": c["company"], "photo": c["photo"] }))); }
        }
    }
    let p = format!("%{}%", q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
    let mut st = s.db.prepare_cached("SELECT email, name, used FROM people WHERE email LIKE ?1 ESCAPE '\\' OR name LIKE ?1 ESCAPE '\\' ORDER BY used DESC, last DESC LIMIT 20")?;
    for row in st.query_map([&p], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))? {
        let (email, name, used) = row?;
        if seen.insert(email.clone()) { out.push((used.min(700), json!({ "name": name, "email": email }))); }
    }
    out.sort_by_key(|o| -o.0);
    Ok(out.into_iter().take(12).map(|o| o.1).collect())
}

/// A file dropped on the program: mail (.eml, .mbox), calendars (.ics), contacts (.vcf, .csv).
fn import_file(e: &Engine, a: &Value) -> Result<Value> {
    let bytes = data(a)?;
    let name = text(a, "name").to_lowercase();
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(400)]).to_uppercase();
    if name.ends_with(".ics") || head.contains("BEGIN:VCALENDAR") {
        let c = ical::parse(&decode_text(&bytes))?;
        let parent = Some(text(a, "parent")).filter(|p| !p.is_empty()).unwrap_or("calendar".into());
        let have = pim::events(e)?;
        let n = c.events.len();
        for mut v in c.events { v.id = have.iter().find(|h| h.uid == v.uid && h.calendar_id == parent).map(|h| h.id.clone()).unwrap_or_default(); v.calendar_id = parent.clone(); pim::put_event(e, &v)?; }
        return Ok(json!({ "kind": "events", "count": n }));
    }
    if name.ends_with(".vcf") || name.ends_with(".csv") || head.contains("BEGIN:VCARD") {
        let t = decode_text(&bytes);
        let l = if name.ends_with(".csv") { vcard::from_csv(&t) } else { vcard::parse(&t) };
        if l.is_empty() { return err("data", "no contacts in this file"); }
        let parent = Some(text(a, "parent")).filter(|p| !p.is_empty()).unwrap_or("contacts".into());
        let have = e.store().items("contact", &parent)?;
        for c in &l { let mut v = json!(c); v["parent"] = parent.clone().into(); v["id"] = have.iter().find(|h| h["uid"] == c.uid.as_str()).map(|h| h["id"].clone()).unwrap_or("".into()); call_put(e, v)?; }
        return Ok(json!({ "kind": "contacts", "count": l.len() }));
    }
    let folder = Some(a["folderId"].as_i64().unwrap_or(0)).filter(|f| *f > 0).or_else(|| e.store().role_folder(1, "archive")).unwrap_or(1);
    let f = e.store().folder(folder)?;
    let l = if name.ends_with(".mbox") || bytes.starts_with(b"From ") { mime::split_mbox(&bytes) } else { vec![bytes] };
    if !l.iter().any(|m| !mime::parse_headers(m).from.email.is_empty()) { return err("data", "no mail in this file"); }
    let s = e.store();
    let tx = s.db.unchecked_transaction()?;
    for raw in &l { let id = s.add_raw(f.account_id, folder, raw, 0, &["\\Seen"])?; if f.remote { s.queue(f.account_id, Some(id), "append", json!({}))?; } }
    tx.commit()?;
    drop(s);
    e.wake(f.account_id);
    e.changed("mail");
    Ok(json!({ "kind": "messages", "count": l.len() }))
}

fn call_put(e: &Engine, v: Value) -> Result<()> {
    let dirty = e.store().item(v["parent"].as_str().unwrap_or(""))?.is_some_and(|b| b["source"]["kind"] == "carddav");
    e.store().put_item("contact", &v, dirty)?;
    e.changed("contacts");
    Ok(())
}
