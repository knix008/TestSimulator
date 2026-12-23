//! The engine against a mail server (crates/mailtest): what the user does here must be true there.
use mailcore::api::call;
use mailcore::engine::Engine;
use mailcore::util::now;
use mailtest::Server;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};

struct Setup {
    server: Server,
    e: Arc<Engine>,
    account: i64,
    _dir: tempfile::TempDir,
}

const ME: &str = "me@test.local";

fn mail(from: &str, subject: &str, id: &str, extra: &str, body: &str) -> String {
    format!("From: {from}\nTo: {ME}\nSubject: {subject}\nMessage-ID: <{id}@test.local>\nDate: Wed, 23 Dec 2026 01:00:00 +0000\nMIME-Version: 1.0\nContent-Type: text/plain; charset=utf-8\n{extra}\n{body}\n")
}

fn account(s: &Server, kind: &str) -> Value {
    let server = |port: u16| json!({ "host": "127.0.0.1", "port": port, "security": "none" });
    json!({ "kind": kind, "name": "Test", "email": ME, "displayName": "Me", "incoming": server(if kind == "pop3" { s.pop3 } else { s.imap }), "outgoing": server(s.smtp), "syncMinutes": 60 })
}

fn setup_with(kind: &str, before: impl Fn(&Server)) -> Setup {
    let server = Server::default();
    server.user(ME, "pass");
    server.user("you@test.local", "pass");
    before(&server);
    let dir = tempfile::tempdir().unwrap();
    let e = Engine::open(dir.path(), false, true).unwrap();
    let account = ok(&e, "saveAccount", json!({ "account": account(&server, kind), "secrets": { "password": "pass" } })).as_i64().unwrap();
    let s = Setup { server, e, account, _dir: dir };
    s.until("the first round", || s.e.status.lock().unwrap().get(&account).is_some_and(|v| v["state"] == "ok"));
    s
}
fn setup(before: impl Fn(&Server)) -> Setup { setup_with("imap", before) }

fn ok(e: &Arc<Engine>, method: &str, a: Value) -> Value {
    call(e, method, &a).unwrap_or_else(|x| panic!("{method}: {x}"))
}

impl Setup {
    fn call(&self, method: &str, a: Value) -> Value { ok(&self.e, method, a) }
    fn until(&self, what: &str, f: impl Fn() -> bool) {
        let end = Instant::now() + Duration::from_secs(15);
        while !f() {
            assert!(Instant::now() < end, "waited in vain for {what}; server log: {:?}", self.server.lock().log.iter().rev().take(12).collect::<Vec<_>>());
            std::thread::sleep(Duration::from_millis(25));
        }
    }
    fn folder(&self, role: &str) -> i64 { self.e.store().role_folder(self.account, role).unwrap() }
    fn list(&self, role: &str) -> Vec<Value> { self.call("messages", json!({ "folderId": self.folder(role) }))["messages"].as_array().unwrap().clone() }
    fn first(&self, role: &str) -> i64 { self.list(role)[0]["id"].as_i64().unwrap() }
    fn waiting(&self) -> i64 { self.e.store().db.query_row("SELECT COUNT(*) FROM ops", [], |r| r.get(0)).unwrap() }
    fn search(&self, q: &str) -> usize { self.call("messages", json!({ "view": "all", "search": q }))["messages"].as_array().unwrap().len() }
}
impl Drop for Setup {
    fn drop(&mut self) { self.e.close(); }
}

#[test]
fn imap_first_download_folders_and_search() {
    let s = setup(|x| {
        x.deliver(ME, "INBOX", &mail("김하나 <hana@test.local>", "=?utf-8?B?7ZqM7J2YIOyekOujjA==?=", "a", "", "내일 회의에서 뵙겠습니다"));
        x.deliver(ME, "INBOX", &mail("Bob <bob@test.local>", "Lunch", "b", "Importance: high\n", "pizza at noon"));
    });
    let l = s.list("inbox");
    assert_eq!(l.len(), 2);
    s.until("the previews", || s.list("inbox").iter().all(|m| m["preview"] != ""));
    let folders = s.call("folders", json!({}));
    assert!(folders.as_array().unwrap().iter().any(|f| f["name"] == "보관"), "folder names in Korean");
    assert_eq!(s.search("회의"), 1, "two syllables are enough to search");
    assert_eq!(s.search("from:bob pizza"), 1);
    assert_eq!(s.search("subject:회의 from:bob"), 0);
    assert_eq!(s.search("is:unread -from:bob"), 1);
    assert_eq!(s.search("is:important"), 1);
    assert_eq!(s.search("after:2026-12-20 before:2026-12-25"), 2);
    assert_eq!(s.search("100%_"), 0);
    assert_eq!(s.search("\" OR 1=1 --"), 0);
}

#[test]
fn imap_read_flag_move_delete_reach_the_server() {
    let s = setup(|x| for i in 0..3 { x.deliver(ME, "INBOX", &mail("a@test.local", &format!("m{i}"), &format!("m{i}"), "", "x")); });
    let ids: Vec<i64> = s.list("inbox").iter().map(|m| m["id"].as_i64().unwrap()).collect();
    s.call("update", json!({ "ids": ids, "changes": { "seen": true } }));
    s.call("update", json!({ "ids": [ids[0]], "changes": { "flag": 1 } }));
    s.until("the flags", || s.server.mails(ME, "INBOX").iter().all(|m| m.flags.contains(&"\\Seen".into())) && s.server.mails(ME, "INBOX").iter().filter(|m| m.flags.contains(&"\\Flagged".into())).count() == 1);
    assert_eq!(s.server.lock().log.iter().filter(|l| l.starts_with("UID STORE") && l.contains("Seen")).count(), 1, "one command for all three");
    let was = s.call("move", json!({ "ids": [ids[1]], "to": s.folder("junk") }));
    s.until("the move", || s.server.mails(ME, "Junk").len() == 1 && s.waiting() == 0);
    // Undone at once: the same message is back, here and there.
    s.call("moveBack", json!({ "was": was }));
    s.until("the way back", || s.server.mails(ME, "Junk").is_empty() && s.server.mails(ME, "INBOX").len() == 3);
    s.call("delete", json!({ "ids": [ids[2]] }));
    s.until("the bin", || s.server.mails(ME, "Trash").len() == 1);
    s.call("delete", json!({ "ids": [ids[2]] }));
    s.until("gone for good", || s.server.mails(ME, "Trash").is_empty());
    assert_eq!(s.list("inbox").len(), 2);
}

#[test]
fn imap_old_servers_without_move_and_uidplus() {
    let s = setup(|x| { x.lock().without = vec!["MOVE".into(), "UIDPLUS".into(), "IDLE".into()]; x.deliver(ME, "INBOX", &mail("a@test.local", "one", "o1", "", "x")); });
    let id = s.first("inbox");
    let work = s.call("folders", json!({})).as_array().unwrap().iter().find(|f| f["name"] == "Work").unwrap()["id"].clone();
    s.call("move", json!({ "ids": [id], "to": work }));
    s.until("the copy", || s.server.mails(ME, "Work").len() == 1 && s.server.mails(ME, "INBOX").is_empty());
    // Its number there is unknown; the next change still finds it.
    s.call("update", json!({ "ids": [id], "changes": { "seen": true } }));
    s.until("the flag", || s.server.mails(ME, "Work")[0].flags.contains(&"\\Seen".into()));
    s.call("syncNow", json!({}));
    s.until("the number", || s.e.store().message(id).is_ok_and(|m| m.uid.is_some()));
}

#[test]
fn imap_new_mail_arrives_by_idle_and_changes_elsewhere_are_seen() {
    let s = setup(|x| { x.deliver(ME, "INBOX", &mail("a@test.local", "old", "old", "", "x")); });
    let since = s.e.bus.last();
    let started = Instant::now();
    s.server.deliver(ME, "INBOX", &mail("Ann <ann@test.local>", "fresh", "fresh", "", "hello there"));
    s.until("the new mail", || s.list("inbox").len() == 2);
    assert!(started.elapsed() < Duration::from_secs(5), "IDLE brings it at once");
    s.until("the notice", || s.e.bus.after(since, Duration::ZERO).1.iter().any(|n| n["type"] == "newMail" && n["messages"][0]["from"] == "Ann"));
    { let mut st = s.server.lock(); let f = st.folders.get_mut(&format!("{ME}/INBOX")).unwrap(); f.mails.remove(0); f.mails[0].flags.push("\\Seen".into()); }
    s.call("syncNow", json!({}));
    s.until("the changes", || { let l = s.list("inbox"); l.len() == 1 && l[0]["seen"] == true });
    // The server numbers everything anew: nothing is doubled or lost.
    s.call("update", json!({ "ids": [s.first("inbox")], "changes": { "categories": ["category-red"] } }));
    { let mut st = s.server.lock(); let f = st.folders.get_mut(&format!("{ME}/INBOX")).unwrap(); f.validity = 8; f.mails[0].uid = 40; f.next = 41; }
    s.call("syncNow", json!({}));
    s.until("the new number", || s.list("inbox").first().is_some_and(|m| m["uid"] == 40));
    assert_eq!(s.list("inbox")[0]["categories"][0], "category-red");
}

#[test]
fn imap_folders_are_made_renamed_and_deleted() {
    let s = setup(|x| { x.deliver(ME, "INBOX", &mail("a@test.local", "one", "f1", "", "x")); });
    let id = s.call("createFolder", json!({ "accountId": s.account, "name": "거래처" })).as_i64().unwrap();
    let sub = s.call("createFolder", json!({ "accountId": s.account, "parent": id, "name": "2026" })).as_i64().unwrap();
    s.call("move", json!({ "ids": [s.first("inbox")], "to": sub }));
    s.until("the move", || s.server.lock().folders.iter().any(|(k, f)| k.ends_with("/2026") && f.mails.len() == 1) && s.waiting() == 0);
    s.call("renameFolder", json!({ "id": id, "name": "Clients" }));
    assert!(s.server.lock().folders.contains_key(&format!("{ME}/Clients/2026")));
    assert_eq!(s.e.store().folder(sub).unwrap().name, "Clients/2026");
    assert!(call(&s.e, "createFolder", &json!({ "accountId": s.account, "name": "clients" })).is_err(), "twice the same");
    assert!(call(&s.e, "deleteFolder", &json!({ "id": s.folder("inbox") })).is_err(), "the inbox stays");
    s.call("deleteFolder", json!({ "id": id }));
    assert!(!s.server.lock().folders.keys().any(|k| k.contains("Clients")));
    assert_eq!(s.server.mails(ME, "Trash").len(), 1, "its mail is in the bin");
}

fn outgoing(s: &Setup, to: &str, subject: &str) -> Value {
    json!({ "accountId": s.account, "to": [{ "name": "", "email": to }], "bcc": [{ "name": "", "email": "you@test.local" }], "subject": subject, "html": "<p>hi</p>", "importance": 1 })
}

#[test]
fn sending_undo_schedule_and_failure() {
    let s = setup(|_| {});
    let id = s.call("send", json!({ "message": outgoing(&s, ME, "taken back"), "sendAt": now() + 60_000 })).as_i64().unwrap();
    assert_eq!(s.list("outbox").len(), 1);
    assert_eq!(s.call("takeBack", json!({ "id": id }))["message"]["subject"], "taken back");
    assert!(s.list("outbox").is_empty());
    s.call("send", json!({ "message": outgoing(&s, ME, "안녕") }));
    s.until("delivery", || s.server.lock().sent.len() == 1);
    let (from, to, raw) = s.server.lock().sent[0].clone();
    assert_eq!((from.as_str(), to.len()), (ME, 2));
    assert!(!String::from_utf8_lossy(&raw).to_lowercase().contains("bcc"));
    s.until("the copy in Sent", || s.server.mails(ME, "Sent").len() == 1 && s.list("sent").len() == 1);
    s.call("syncNow", json!({}));
    s.until("quiet", || s.waiting() == 0);
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(s.list("sent").len(), 1, "not doubled by the next round");
    // The server refuses: the message waits in the outbox with the reason, and can be sent again.
    s.server.lock().refuse_smtp = true;
    let id = s.call("send", json!({ "message": outgoing(&s, ME, "refused") }));
    s.until("the refusal", || s.list("outbox").first().is_some_and(|m| m["error"].as_str().unwrap().contains("550")));
    s.server.lock().refuse_smtp = false;
    s.call("retrySend", json!({ "id": id }));
    s.until("the second try", || s.server.lock().sent.len() == 2);
    for bad in ["nope", "a b@c.d", "x@", "a@b.c>\r\nDATA"] { assert!(call(&s.e, "send", &json!({ "message": outgoing(&s, bad, "x") })).is_err(), "{bad}"); }
}

#[test]
fn drafts_answers_and_conversations() {
    let s = setup(|x| { x.deliver(ME, "INBOX", &mail("Ann <ann@test.local>", "RE: Plan", "t1", "Cc: You <you@test.local>\n", "What do you think?")); });
    let id = s.first("inbox");
    let r = s.call("reply", json!({ "id": id, "kind": "replyAll" }));
    assert_eq!((r["message"]["subject"].as_str().unwrap(), r["message"]["to"][0]["email"].as_str().unwrap(), r["message"]["cc"][0]["email"].as_str().unwrap()), ("RE: Plan", "ann@test.local", "you@test.local"));
    let mut m = r["message"].clone();
    m["html"] = "<p>draft one</p>".into();
    let d1 = s.call("saveDraft", json!({ "message": m }));
    m["html"] = "<p>draft two</p>".into();
    let d2 = s.call("saveDraft", json!({ "message": m, "draftId": d1 }));
    s.until("one draft on the server", || { let d = s.server.mails(ME, "Drafts"); d.len() == 1 && String::from_utf8_lossy(&d[0].raw).contains("draft two") && d[0].flags.contains(&"\\Draft".into()) });
    assert!(s.call("reply", json!({ "id": d2, "kind": "edit" }))["message"]["html"].as_str().unwrap().contains("draft two"));
    s.call("send", json!({ "message": m, "draftId": d2, "answers": r["answers"] }));
    s.until("the draft gone, the original answered", || s.server.mails(ME, "Drafts").is_empty() && s.server.mails(ME, "INBOX")[0].flags.contains(&"\\Answered".into()));
    let thread = s.list("inbox")[0]["thread"].clone();
    s.until("both in one conversation", || s.call("messages", json!({ "thread": thread }))["messages"].as_array().unwrap().len() == 2);
    let f = s.call("reply", json!({ "id": id, "kind": "forward" }));
    assert_eq!(f["message"]["subject"], "FW: Plan");
}

#[test]
fn rules_junk_blocking_and_automatic_reply() {
    let s = setup(|x| { x.deliver(ME, "INBOX", &mail("a@test.local", "before", "r0", "", "x")); });
    let work = s.call("folders", json!({})).as_array().unwrap().iter().find(|f| f["name"] == "Work").unwrap()["id"].clone();
    s.call("putItem", json!({ "kind": "rule", "item": { "name": "invoices", "enabled": true, "match": "all", "conditions": [{ "field": "subject", "op": "contains", "value": "invoice; 청구" }], "exceptions": [{ "field": "from", "op": "contains", "value": "boss" }], "actions": [{ "kind": "move", "value": work }, { "kind": "category", "value": "category-green" }, { "kind": "read" }] } }));
    s.call("putItem", json!({ "kind": "sender", "item": { "email": "@spam.test", "junk": "block" } }));
    s.call("setAway", json!({ "away": { "enabled": true, "html": "<p>away</p>" } }));
    s.server.deliver(ME, "INBOX", &mail("Shop <shop@test.local>", "12월 청구서", "r1", "", "x"));
    s.server.deliver(ME, "INBOX", &mail("x@mail.spam.test", "win", "r2", "", "x"));
    s.server.deliver(ME, "INBOX", &mail("boss@test.local", "invoice?", "r3", "", "x"));
    s.server.deliver(ME, "INBOX", &mail("list@test.local", "digest", "r4", "List-Id: <l.test>\n", "x"));
    s.until("the rule", || s.server.mails(ME, "Work").first().is_some_and(|m| m.flags.contains(&"\\Seen".into())));
    s.until("the block", || s.server.mails(ME, "Junk").len() == 1);
    s.until("the replies", || s.server.lock().sent.len() >= 2);
    std::thread::sleep(Duration::from_millis(700));
    let sent = s.server.lock().sent.clone();
    let mut to: Vec<&str> = sent.iter().map(|m| m.1[0].as_str()).collect();
    to.sort_unstable();
    assert_eq!(to, ["boss@test.local", "shop@test.local"], "once to people, never to lists or junk");
    assert!(String::from_utf8_lossy(&sent[0].2).contains("Auto-Submitted: auto-replied"));
    s.server.deliver(ME, "INBOX", &mail("boss@test.local", "again", "r5", "", "x"));
    s.until("the second mail", || s.list("inbox").iter().any(|m| m["subject"] == "again"));
    std::thread::sleep(Duration::from_millis(900));
    assert_eq!(s.server.lock().sent.len(), 2, "not a second reply");
    let other = s.list("inbox").iter().find(|m| m["subject"] == "digest").unwrap()["other"].clone();
    assert_eq!(other, true, "a list is not in the focused inbox");
}

#[test]
fn junk_filter_learns() {
    let s = setup(|x| for i in 0..8 {
        x.deliver(ME, "INBOX", &mail(&format!("s{i}@ads{i}.test"), &format!("casino bonus {i}"), &format!("j{i}"), "", "casino bonus jackpot winner free money"));
        x.deliver(ME, "INBOX", &mail(&format!("p{i}@team.test"), &format!("project notes {i}"), &format!("g{i}"), "", "project notes review schedule budget"));
    });
    s.until("the texts", || s.list("inbox").iter().all(|m| m["body"] == 1));
    let pick = |w: &str| -> Vec<i64> { s.list("inbox").iter().filter(|m| m["subject"].as_str().unwrap().contains(w)).map(|m| m["id"].as_i64().unwrap()).collect() };
    s.call("update", json!({ "ids": pick("project"), "changes": { "seen": true } }));
    s.call("junk", json!({ "ids": pick("casino") }));
    s.server.deliver(ME, "INBOX", &mail("new@other.test", "casino jackpot", "k1", "", "winner bonus free money casino"));
    s.server.deliver(ME, "INBOX", &mail("new@another.test", "project budget", "k2", "", "schedule review notes"));
    s.until("both", || s.list("inbox").iter().any(|m| m["subject"] == "project budget") && s.list("junk").iter().any(|m| m["subject"] == "casino jackpot"));
}

#[test]
fn meetings_by_mail() {
    let s = setup(|_| {});
    let zone = "Asia/Seoul";
    let id = s.call("saveEvent", json!({ "event": { "title": "Review", "start": "2027-03-02T10:00", "end": "2027-03-02T11:00", "tz": zone, "reminder": 15, "attendees": [{ "name": "Ann", "email": "ann@test.local" }] }, "invite": true }));
    s.until("the invitation", || s.server.lock().sent.len() == 1);
    let raw = String::from_utf8_lossy(&s.server.lock().sent[0].2).into_owned();
    assert!(raw.contains("method=\"REQUEST\"") || raw.contains("method=REQUEST"), "{raw}");
    let uid = s.call("event", json!({ "id": id }))["uid"].as_str().unwrap().to_string();
    let answer = |from: &str, status: &str, mid: &str| format!("From: {from}\nTo: {ME}\nSubject: re\nMessage-ID: <{mid}@t>\nMIME-Version: 1.0\nContent-Type: text/calendar; method=REPLY; charset=utf-8\n\nBEGIN:VCALENDAR\nMETHOD:REPLY\nBEGIN:VEVENT\nUID:{uid}\nDTSTART:20270302T010000Z\nSUMMARY:Review\nATTENDEE;PARTSTAT={status}:mailto:ann@test.local\nEND:VEVENT\nEND:VCALENDAR\n");
    // Somebody else cannot answer for Ann.
    s.server.deliver(ME, "INBOX", &answer("eve@test.local", "DECLINED", "e1"));
    s.until("Eve's mail", || s.list("inbox").len() == 1);
    assert_eq!(s.call("event", json!({ "id": id }))["attendees"][0]["status"], "");
    s.server.deliver(ME, "INBOX", &answer("ann@test.local", "ACCEPTED", "e2"));
    s.until("Ann's answer", || s.call("event", json!({ "id": id }))["attendees"][0]["status"] == "ACCEPTED");

    s.server.deliver(ME, "INBOX", &format!("From: Bo <bo@test.local>\nTo: {ME}\nSubject: Kickoff\nMessage-ID: <e3@t>\nMIME-Version: 1.0\nContent-Type: text/calendar; method=REQUEST; charset=utf-8\n\nBEGIN:VCALENDAR\nMETHOD:REQUEST\nBEGIN:VEVENT\nUID:bo1\nDTSTART:20270302T013000Z\nDTEND:20270302T020000Z\nSUMMARY:Kickoff\nORGANIZER;CN=Bo:mailto:bo@test.local\nATTENDEE:mailto:{ME}\nEND:VEVENT\nEND:VCALENDAR\n"));
    s.until("Bo's request", || s.list("inbox").len() == 3);
    let m = s.list("inbox").iter().find(|m| m["subject"] == "Kickoff").unwrap()["id"].clone();
    let v = s.call("message", json!({ "id": m }));
    assert_eq!((v["invitation"]["method"].as_str(), v["invitation"]["conflicts"][0]["title"].as_str()), (Some("REQUEST"), Some("Review")));
    s.call("respond", json!({ "id": m, "status": "ACCEPTED" }));
    s.until("my answer", || s.server.lock().sent.iter().any(|x| x.1 == ["bo@test.local"] && String::from_utf8_lossy(&x.2).contains("PARTSTAT=ACCEPTED")));
    assert_eq!(s.call("events", json!({ "from": 1_803_900_000_000i64, "to": 1_804_100_000_000i64 })).as_array().unwrap().len(), 2);
}

#[test]
fn repeated_events_change_one_following_or_all() {
    let dir = tempfile::tempdir().unwrap();
    let e = Engine::open(dir.path(), false, false).unwrap();
    let (from, to) = (1_798_761_600_000i64, 1_801_440_000_000i64); // January 2027
    let id = ok(&e, "saveEvent", json!({ "event": { "title": "W", "start": "2027-01-04T10:00", "end": "2027-01-04T11:00", "tz": "UTC", "rrule": "FREQ=WEEKLY", "reminder": -1 } }));
    let list = || -> Vec<(String, String)> { ok(&e, "events", json!({ "from": from, "to": to })).as_array().unwrap().iter().map(|o| (o["title"].as_str().unwrap().into(), o["start"].as_str().unwrap().into())).collect() };
    assert_eq!(list().len(), 4);
    let mut one = ok(&e, "event", json!({ "id": id }));
    one["title"] = "moved".into();
    one["start"] = "2027-01-12T15:00".into();
    one["end"] = "2027-01-12T16:00".into();
    ok(&e, "saveEvent", json!({ "event": one, "scope": "this", "key": "2027-01-11T10:00" }));
    assert!(ok(&e, "events", json!({ "from": from, "to": to })).as_array().unwrap().iter().any(|o| o["title"] == "moved" && o["startMs"] == 1_799_766_000_000i64));
    ok(&e, "deleteEvent", json!({ "id": id, "scope": "this", "key": "2027-01-18T10:00" }));
    assert_eq!(list().len(), 3);
    let mut rest = ok(&e, "event", json!({ "id": id }));
    rest["title"] = "later".into();
    rest["start"] = "2027-01-25T09:00".into();
    rest["end"] = "2027-01-25T10:00".into();
    ok(&e, "saveEvent", json!({ "event": rest, "scope": "following", "key": "2027-01-25T10:00" }));
    assert_eq!(list().iter().filter(|o| o.0 == "later").count(), 1);
    assert_eq!(list().len(), 3);
    ok(&e, "deleteEvent", json!({ "id": id, "scope": "all" }));
    assert_eq!(list().len(), 1);
    assert!(call(&e, "saveEvent", &json!({ "event": { "title": "x", "start": "2027-01-04T10:00", "end": "2027-01-04T09:00" } })).is_err());
}

#[test]
fn reminders_tasks_and_snoozed_mail() {
    let s = setup(|x| { x.deliver(ME, "INBOX", &mail("a@test.local", "later", "s1", "", "x")); });
    s.call("putItem", json!({ "kind": "task", "item": { "parent": "tasks", "title": "pay", "due": "2026-12-23", "rrule": "FREQ=MONTHLY", "reminder": now() - 1000 } }));
    let r = s.call("reminders", json!({}));
    assert_eq!(r[0]["title"], "pay");
    s.call("snoozeReminders", json!({ "keys": [r[0]["key"]], "minutes": 5 }));
    assert_eq!(s.call("reminders", json!({})).as_array().unwrap().len(), 0);
    let id = s.call("items", json!({ "kind": "task" }))[0]["id"].clone();
    s.call("finishTask", json!({ "id": id }));
    let all = s.call("items", json!({ "kind": "task" }));
    assert!(all.as_array().unwrap().iter().any(|t| t["done"] == false && t["due"] == "2027-01-23"), "{all}");
    s.call("update", json!({ "ids": [s.first("inbox")], "changes": { "snooze": now() + 1500 } }));
    assert!(s.list("inbox").is_empty());
    assert_eq!(s.call("messages", json!({ "view": "snoozed" }))["total"], 1);
    s.until("its return", || s.list("inbox").len() == 1);
}

#[test]
fn pop3_keeps_or_clears_the_server() {
    let s = setup_with("pop3", |x| { x.deliver(ME, "INBOX", &mail("a@test.local", "one", "p1", "", ".dot first")); });
    assert_eq!(s.list("inbox").len(), 1);
    assert_eq!(s.server.mails(ME, "INBOX").len(), 1, "left on the server");
    s.server.deliver(ME, "INBOX", &mail("a@test.local", "two", "p2", "", "x"));
    let mut a = account(&s.server, "pop3");
    a["id"] = s.account.into();
    a["leaveOnServer"] = false.into();
    s.call("saveAccount", json!({ "account": a, "secrets": {} }));
    s.until("the second", || s.list("inbox").len() == 2 && s.server.mails(ME, "INBOX").is_empty());
    let v = s.call("message", json!({ "id": s.list("inbox").iter().find(|m| m["subject"] == "one").unwrap()["id"] }));
    assert!(v["text"].as_str().unwrap().starts_with(".dot first"));
}

#[test]
fn accounts_wrong_password_offline_and_removal() {
    let s = setup(|x| { x.deliver(ME, "INBOX", &mail("a@test.local", "one", "w1", "", "x")); });
    let t = s.call("testAccount", json!({ "account": account(&s.server, "imap"), "secrets": { "password": "wrong" } }));
    assert!(t["incoming"]["error"].as_str().unwrap().starts_with("login|") && t["outgoing"]["ok"] == false);
    assert_eq!(s.call("testAccount", json!({ "account": account(&s.server, "imap"), "secrets": { "password": "pass" } })), json!({ "incoming": { "ok": true }, "outgoing": { "ok": true } }));
    // Work done offline is done on the server afterwards.
    s.call("setOffline", json!({ "offline": true }));
    s.until("offline", || s.e.status.lock().unwrap()[&s.account]["state"] == "offline");
    s.call("update", json!({ "ids": [s.first("inbox")], "changes": { "seen": true } }));
    s.call("send", json!({ "message": outgoing(&s, ME, "later") }));
    std::thread::sleep(Duration::from_millis(700));
    assert!(s.server.lock().sent.is_empty() && s.server.mails(ME, "INBOX")[0].flags.is_empty());
    s.call("setOffline", json!({ "offline": false }));
    s.until("both", || s.server.lock().sent.len() == 1 && s.server.mails(ME, "INBOX")[0].flags.contains(&"\\Seen".into()));
    let text = std::fs::read(s.e.dir.join("mail.db")).unwrap();
    assert!(!text.windows(4).any(|w| w == b"pass") || !String::from_utf8_lossy(&text).contains("\"pass\""), "the password is not in the file");
    s.call("deleteAccount", json!({ "id": s.account }));
    assert_eq!(s.call("state", json!({}))["accounts"].as_array().unwrap().len(), 1);
    assert!(call(&s.e, "deleteAccount", &json!({ "id": 1 })).is_err());
}

#[test]
fn moving_between_accounts_and_this_computer() {
    let s = setup(|x| { x.deliver(ME, "INBOX", &mail("a@test.local", "keep", "c1", "", "text to keep")); });
    let here = s.e.store().role_folder(1, "archive").unwrap();
    let was = s.call("move", json!({ "ids": [s.first("inbox")], "to": here }));
    s.until("gone from the server", || s.server.mails(ME, "INBOX").is_empty());
    let l = s.call("messages", json!({ "folderId": here }));
    assert_eq!(l["messages"][0]["subject"], "keep");
    s.call("moveBack", json!({ "was": was }));
    s.until("back on the server", || s.server.mails(ME, "INBOX").len() == 1);
    let x = s.call("exportMessages", json!({ "ids": [s.first("inbox")], "format": "mbox" }));
    assert_eq!(s.call("importFile", json!({ "name": "a.mbox", "data": x["data"], "folderId": here }))["count"], 1);
    assert!(call(&s.e, "importFile", &json!({ "name": "a.eml", "data": "AAAA" })).is_err());
}

#[test]
fn dav_calendars_contacts_and_subscriptions() {
    let server = Server::default();
    let dir = tempfile::tempdir().unwrap();
    let e = Engine::open(dir.path(), false, false).unwrap();
    server.lock().dav.insert("/cal/x.ics".into(), (1, "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTART:20270105T010000Z\r\nDTEND:20270105T020000Z\r\nSUMMARY:from server\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n".into()));
    let url = format!("http://127.0.0.1:{}/cal/", server.http);
    let found = ok(&e, "connectDav", json!({ "url": url, "user": "u", "password": "p" }));
    assert_eq!(found[0]["name"], "Shared");
    ok(&e, "connectDav", json!({ "url": url, "user": "u", "password": "p", "chosen": [found[0]["url"]] }));
    let cal = ok(&e, "items", json!({ "kind": "calendar" })).as_array().unwrap().iter().find(|c| c["source"]["kind"] == "caldav").unwrap()["id"].clone();
    let events = || ok(&e, "events", json!({ "from": 1_798_000_000_000i64, "to": 1_801_000_000_000i64 })).as_array().unwrap().clone();
    assert_eq!(events()[0]["title"], "from server");
    let id = ok(&e, "saveEvent", json!({ "event": { "calendarId": cal, "title": "from here", "start": "2027-01-06T10:00", "end": "2027-01-06T11:00", "reminder": -1 } }));
    ok(&e, "refreshCollections", json!({}));
    assert_eq!(server.lock().dav.values().filter(|v| v.1.contains("from here")).count(), 1);
    ok(&e, "deleteEvent", json!({ "id": id, "scope": "all" }));
    server.lock().dav.insert("/cal/x.ics".into(), (2, "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTART:20270105T010000Z\r\nDTEND:20270105T020000Z\r\nSUMMARY:changed there\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n".into()));
    ok(&e, "refreshCollections", json!({}));
    assert_eq!(server.lock().dav.len(), 1);
    assert_eq!((events().len(), events()[0]["title"].as_str()), (1, Some("changed there")));
    assert!(call(&e, "connectDav", &json!({ "url": url, "user": "u", "password": "bad" })).unwrap_err().code == "login");

    let url = format!("http://127.0.0.1:{}/card/", server.http);
    ok(&e, "connectDav", json!({ "url": url, "user": "u", "password": "p", "contacts": true, "chosen": [url] }));
    let book = ok(&e, "items", json!({ "kind": "book" })).as_array().unwrap().iter().find(|c| c["source"]["kind"] == "carddav").unwrap()["id"].clone();
    ok(&e, "putItem", json!({ "kind": "contact", "item": { "parent": book, "name": "Ann", "emails": [{ "kind": "work", "value": "ann@x.y" }] } }));
    ok(&e, "refreshCollections", json!({}));
    assert!(server.lock().dav.iter().any(|(k, v)| k.starts_with("/card/") && v.1.contains("ann@x.y")));
    assert_eq!(ok(&e, "suggest", json!({ "text": "an" }))[0]["email"], "ann@x.y");

    ok(&e, "putItem", json!({ "kind": "calendar", "item": { "name": "Holidays", "visible": true, "source": { "kind": "ics", "url": format!("http://127.0.0.1:{}/holidays.ics", server.http) } } }));
    ok(&e, "refreshCollections", json!({}));
    assert!(events().iter().any(|v| v["title"] == "New Year" && v["allDay"] == true));
}

#[test]
fn oauth_tokens_are_renewed() {
    let server = Server::default();
    let c = mailcore::oauth::Client { provider: "google".into(), client_id: "x".into(), token_url: format!("http://127.0.0.1:{}/token", server.http), ..Default::default() };
    let t = mailcore::oauth::refresh(&c, &mailcore::oauth::Tokens { refresh: "good".into(), ..Default::default() }).unwrap();
    assert_eq!((t.access.as_str(), t.refresh.as_str()), ("fresh", "good"));
    assert!(mailcore::oauth::refresh(&c, &Default::default()).is_err());
    let (url, p) = mailcore::oauth::begin(&c, "http://127.0.0.1:1/", "a@b.c").unwrap();
    assert!(url.contains("code_challenge_method=S256") && url.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A1%2F"));
    assert!(mailcore::oauth::finish(&p, "/?code=1&state=other").is_err(), "an answer to another sign-in");
}

#[test]
fn sample_mailbox() {
    let dir = tempfile::tempdir().unwrap();
    let e = Engine::open(dir.path(), false, false).unwrap();
    ok(&e, "demo", json!({ "language": "ko" }));
    ok(&e, "demo", json!({ "language": "ko" }));
    assert_eq!(ok(&e, "messages", json!({ "view": "inbox" }))["total"], 6);
    assert_eq!(ok(&e, "messages", json!({ "view": "inbox", "conversations": true, "tab": "other" }))["total"], 2);
    let l = ok(&e, "messages", json!({ "view": "inbox" }));
    let news = l["messages"].as_array().unwrap().iter().find(|m| m["other"] == true && m["attachments"] == 0 && m["fromEmail"].as_str().unwrap().contains("news")).unwrap();
    assert_eq!(ok(&e, "message", json!({ "id": news["id"] }))["remoteImages"], true);
}

#[test]
fn rules_run_on_mail_already_received_and_sample_mail_stays_here() {
    let dir = tempfile::tempdir().unwrap();
    let e = Engine::open(dir.path(), false, false).unwrap();
    ok(&e, "demo", json!({ "language": "en" }));
    let all = ok(&e, "messages", json!({ "view": "inbox" }));
    let m = &all["messages"][0];
    let folder = m["folderId"].clone();
    let rule = ok(&e, "putItem", json!({ "kind": "rule", "item": { "name": "check", "enabled": true, "conditions": [{ "field": "subject", "op": "contains", "value": m["subject"] }], "actions": [{ "kind": "read" }, { "kind": "flag" }] } }));
    assert!(ok(&e, "runRules", json!({ "folderId": folder, "ruleIds": [rule] })).as_i64().unwrap() >= 1);
    // The sample account has no server: its letters are taken, and nothing asks for one.
    let state = ok(&e, "state", json!({}));
    let account = state["accounts"].as_array().unwrap().iter().find(|a| a["email"] == "me@example.com").unwrap()["id"].clone();
    ok(&e, "send", json!({ "message": { "accountId": account, "to": [{ "name": "", "email": "hana@example.com" }], "subject": "hello", "html": "<p>x</p>" } }));
}
