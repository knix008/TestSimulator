//! Team chat files and push, whiteboard pages and boards kept on the server, surveys, questions about
//! the meeting, turning slides, sign language, captions and chapters of a recording, two-step
//! sign-in, groups, the organization's directory (LDAP) and account provisioning (SCIM).
mod common;

use common::*;
use mymeet_server::ldap::{children, read_tlv, tlv};
use mymeet_server::{admin, push, totp};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

fn admin_call(run: &mymeet_server::Running, cmd: &str, args: Value) -> Value {
    admin::call(&run.hub, cmd, &args, "test").unwrap_or_else(|e| panic!("{cmd}: {e}"))
}

/// A host in a new meeting, and its code and host key.
fn meeting(port: u16, settings: Value) -> (Ws, String, String) {
    let (mut host, _) = Ws::hello(port, "Host");
    host.send(json!({ "t": "create", "title": "Plan", "settings": settings }));
    let c = host.expect("created");
    host.expect("joined");
    (host, c["code"].as_str().unwrap().into(), c["hostKey"].as_str().unwrap().into())
}

fn guest(port: u16, code: &str, name: &str) -> (Ws, u64) {
    let (mut g, _) = Ws::hello(port, name);
    g.send(json!({ "t": "join", "code": code }));
    let j = g.expect("joined");
    let id = j["self"]["id"].as_u64().unwrap();
    (g, id)
}

fn team(port: u16, name: &str) -> (Ws, String, String) {
    let (mut w, hello) = Ws::hello(port, name);
    w.send(json!({ "t": "team", "op": "open", "secret": format!("{name}-secret-0123456789"), "name": name }));
    let st = w.expect_where(|v| v["t"] == "team" && v["op"] == "state");
    (w, st["me"].as_str().unwrap().into(), hello["token"].as_str().unwrap().into())
}

fn code_of(secret: &str) -> String {
    totp::code_at(&totp::from_base32(secret).unwrap(), mymeet_server::config::now_ms() / 30_000)
}

#[test]
fn team_chat_files_threads_and_changes() {
    let (port, dir, _run) = server();
    let (mut ann, _, ann_token) = team(port, "Ann");
    let (mut bob, bob_key, bob_token) = team(port, "Bob");
    let (_eve, _, eve_token) = team(port, "Eve");
    ann.send(json!({ "t": "team", "op": "create", "name": "Plans", "public": false, "members": [bob_key] }));
    let ch = ann.expect_where(|v| v["op"] == "channel")["channel"]["id"].as_u64().unwrap();
    let head = |t: &str| format!("X-Meet-Token: {t}\r\nX-Team-Channel: {ch}\r\nX-File-Name: a%20b.txt\r\n");
    assert_eq!(http(port, "POST", "/files", &head(&eve_token), b"no").0, 403, "not a member");
    let (status, _, body) = http(port, "POST", "/files", &head(&ann_token), b"the plan");
    assert_eq!(status, 200);
    let file = json_of(&body)["id"].as_str().unwrap().to_string();
    ann.send(json!({ "t": "team", "op": "send", "channel": ch, "text": "", "file": { "id": file } }));
    let got = bob.expect_where(|v| v["op"] == "msg");
    assert_eq!((got["msg"]["file"]["name"].as_str(), got["msg"]["file"]["size"].as_u64()), (Some("a b.txt"), Some(8)));
    let id = got["msg"]["id"].as_u64().unwrap();
    let get = |t: &str| http(port, "GET", &format!("/files/{file}?token={t}"), "", b"");
    assert_eq!(get(&bob_token).2, b"the plan");
    assert_ne!(get(&eve_token).0, 200, "someone outside the channel does not get it");
    // An answer in a thread, a reaction, a change, then the message goes with its file.
    bob.send(json!({ "t": "team", "op": "send", "channel": ch, "text": "Thanks", "thread": id }));
    let c = ann.expect_where(|v| v["op"] == "changed");
    assert_eq!(c["msg"]["replies"], 1);
    ann.send(json!({ "t": "team", "op": "thread", "channel": ch, "id": id }));
    assert_eq!(ann.expect_where(|v| v["op"] == "thread")["messages"][1]["text"], "Thanks");
    bob.send(json!({ "t": "team", "op": "react", "channel": ch, "id": id, "emoji": "👍" }));
    assert_eq!(ann.expect_where(|v| v["op"] == "changed")["msg"]["reactions"]["👍"][0], bob_key.as_str());
    bob.send(json!({ "t": "team", "op": "edit", "channel": ch, "id": id, "text": "mine now" }));
    assert!(bob.expect("error")["code"].is_string(), "only its writer changes a message");
    ann.send(json!({ "t": "team", "op": "edit", "channel": ch, "id": id, "text": "The plan, again" }));
    assert_eq!(bob.expect_where(|v| v["op"] == "changed" && v["msg"]["text"] == "The plan, again")["msg"]["edited"].as_u64().map(|t| t > 0), Some(true));
    ann.send(json!({ "t": "team", "op": "delete", "channel": ch, "id": id }));
    bob.expect_where(|v| v["op"] == "changed" && v["msg"]["deleted"] == true);
    assert_ne!(get(&bob_token).0, 200, "its file is gone");
    let _ = std::fs::remove_dir_all(dir);
}

/// A push service on this computer: keeps what it was sent.
type Pushed = Arc<Mutex<Vec<(String, Vec<u8>)>>>;
fn push_service(status: &'static str) -> (String, Pushed) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://127.0.0.1:{}/send/1", l.local_addr().unwrap().port());
    let got = Pushed::default();
    let keep = got.clone();
    std::thread::spawn(move || {
        for s in l.incoming() {
            let Ok(mut s) = s else { return };
            let mut all = Vec::new();
            let mut chunk = [0u8; 8192];
            loop {
                let n = s.read(&mut chunk).unwrap_or(0);
                all.extend_from_slice(&chunk[..n]);
                let Some(p) = all.windows(4).position(|w| w == b"\r\n\r\n") else { if n == 0 { break } else { continue } };
                let head = String::from_utf8_lossy(&all[..p]).to_string();
                let len: usize = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap())).unwrap_or(0);
                if all.len() >= p + 4 + len {
                    keep.lock().unwrap().push((head, all[p + 4..p + 4 + len].to_vec()));
                    let _ = s.write_all(format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes());
                    break;
                }
                if n == 0 {
                    break;
                }
            }
        }
    });
    (url, got)
}

#[test]
fn a_closed_browser_gets_a_push_message() {
    let (port, dir, run) = server();
    let (url, got) = push_service("201 Created");
    let (mut ann, ann_key, _) = team(port, "Ann");
    let (mut bob, _, _) = team(port, "Bob");
    bob.send(json!({ "t": "push", "op": "key" }));
    let key = bob.expect("push")["key"].as_str().unwrap().to_string();
    assert_eq!(key.len(), 87, "an uncompressed point in base64url");
    let keys = push::browser::Keys::new();
    let sub = json!({ "t": "push", "op": "subscribe", "lang": "ko", "subscription": { "endpoint": url, "keys": { "p256dh": keys.p256dh(), "auth": keys.auth() } } });
    bob.send(sub.clone());
    assert_eq!(bob.expect("error")["code"], "push.badSubscription", "an address of the server's own network is refused");
    run.hub.push_anywhere.store(true, std::sync::atomic::Ordering::Relaxed);
    bob.send(sub);
    assert_eq!(bob.expect("push")["op"], "on");
    bob.send(json!({ "t": "team", "op": "dm", "to": ann_key }));
    let ch = ann.expect_where(|v| v["op"] == "channel")["channel"]["id"].as_u64().unwrap();
    ann.send(json!({ "t": "team", "op": "send", "channel": ch, "text": "while here" }));
    bob.expect_where(|v| v["op"] == "msg");
    drop(bob);
    std::thread::sleep(Duration::from_millis(300));
    assert!(got.lock().unwrap().is_empty(), "nothing while the window is open");
    ann.send(json!({ "t": "team", "op": "send", "channel": ch, "text": "Call me 전화해" }));
    let end = Instant::now() + Duration::from_secs(8);
    while got.lock().unwrap().is_empty() {
        assert!(Instant::now() < end, "no push message");
        std::thread::sleep(Duration::from_millis(50));
    }
    let (head, body) = got.lock().unwrap()[0].clone();
    assert!(head.to_ascii_lowercase().contains("content-encoding: aes128gcm") && head.contains("vapid t="), "{head}");
    let text: Value = serde_json::from_str(&keys.open(&body).expect("sealed for this browser")).unwrap();
    assert_eq!((text["title"].as_str(), text["body"].as_str(), text["open"].as_str()), (Some("Ann"), Some("Call me 전화해"), Some(format!("/?team={ch}").as_str())));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_browser_that_took_its_permission_back_is_forgotten() {
    let (port, dir, run) = server();
    run.hub.push_anywhere.store(true, std::sync::atomic::Ordering::Relaxed);
    let (url, got) = push_service("410 Gone");
    let (mut ann, _, _) = team(port, "Ann");
    ann.send(json!({ "t": "push", "op": "key" }));
    ann.expect("push");
    let keys = push::browser::Keys::new();
    ann.send(json!({ "t": "push", "op": "subscribe", "subscription": { "endpoint": url, "keys": { "p256dh": keys.p256dh(), "auth": keys.auth() } } }));
    ann.expect("push");
    ann.send(json!({ "t": "push", "op": "test" }));
    assert_eq!(ann.expect_where(|v| v["op"] == "tested")["count"], 1);
    let end = Instant::now() + Duration::from_secs(8);
    while !run.hub.push.lock().unwrap().subs.is_empty() {
        assert!(Instant::now() < end, "still kept after {} tries", got.lock().unwrap().len());
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn whiteboard_pages_and_boards_kept_for_another_meeting() {
    let (port, dir, _run) = server();
    let (mut host, code, _) = meeting(port, json!({}));
    let (mut bob, _) = guest(port, &code, "Bob");
    let secret = json!({ "t": "team", "op": "open", "secret": "host-secret-0123456789", "name": "Host" });
    host.send(secret.clone());
    host.expect_where(|v| v["op"] == "state");
    let line = |page: u64| json!({ "t": "wb", "op": { "k": "line", "x": 1, "y": 2, "x2": 3, "y2": 4, "page": page } });
    host.send(line(1));
    assert_eq!(bob.expect("wb")["op"]["page"], 1);
    host.send(json!({ "t": "wb", "op": { "k": "addPage", "name": "Second", "page": 1 } }));
    let m = bob.expect_where(|v| v["t"] == "meeting" && v["m"]["wbPages"].as_array().map(|a| a.len()) == Some(2));
    let second = m["m"]["wbPages"][1]["id"].as_u64().unwrap();
    assert_eq!(m["m"]["wbPages"][1]["name"], "Second");
    bob.send(line(second));
    assert_eq!(host.expect_where(|v| v["t"] == "wb" && v["op"]["k"] == "line" && v["op"]["page"] == second)["op"]["page"], second);
    bob.send(json!({ "t": "wb", "op": { "k": "go", "page": second } }));
    bob.send(json!({ "t": "wb", "op": { "k": "clear", "page": 1 } }));
    assert_eq!(host.expect_where(|v| v["t"] == "wb" && v["op"]["k"] != "go" && v["op"]["k"] != "line")["op"], json!({ "k": "clear", "page": 1 }), "a participant does not turn everyone's page");
    host.send(json!({ "t": "board", "op": "save", "name": "Design" }));
    let saved = host.expect_where(|v| v["op"] == "saved")["id"].as_str().unwrap().to_string();
    let list = host.expect_where(|v| v["t"] == "board" && v["op"] == "list");
    assert_eq!((list["boards"][0]["pages"].as_u64(), list["boards"][0]["items"].as_u64(), list["boards"][0]["mine"].as_bool()), (Some(2), Some(1), Some(true)));
    // Another meeting: the saved board comes after what is there.
    let (mut host2, code2, _) = meeting(port, json!({}));
    let (mut eve, _) = guest(port, &code2, "Eve");
    eve.send(json!({ "t": "team", "op": "open", "secret": "eve-secret-0123456789", "name": "Eve" }));
    eve.expect_where(|v| v["op"] == "state");
    eve.send(json!({ "t": "board", "op": "open", "id": saved }));
    assert_eq!(eve.expect("error")["code"], "board.notFound", "someone else's, not shared");
    host2.send(secret);
    host2.expect_where(|v| v["op"] == "state");
    host2.send(line(1));
    host2.send(json!({ "t": "board", "op": "open", "id": saved, "mode": "add" }));
    let all = eve.expect("wbAll");
    assert_eq!(all["ops"].as_array().unwrap().len(), 2);
    assert_eq!(all["ops"][1]["page"].as_u64().unwrap(), all["page"].as_u64().unwrap() + 1, "its drawing is on its own second page");
    host2.send(json!({ "t": "board", "op": "share", "id": saved, "on": true }));
    host2.expect_where(|v| v["op"] == "list" && v["boards"][0]["shared"] == true);
    eve.send(json!({ "t": "board", "op": "delete", "id": saved }));
    assert_eq!(eve.expect("error")["code"], "board.notYours");
    eve.send(json!({ "t": "board", "op": "open", "id": saved }));
    assert_eq!(eve.expect("wbAll")["ops"].as_array().unwrap().len(), 1, "shared: it replaces what is there");
    host2.send(json!({ "t": "board", "op": "delete", "id": saved }));
    host2.expect_where(|v| v["op"] == "list" && v["boards"].as_array().unwrap().is_empty());
    assert!(!dir.join("boards").join(format!("{saved}.json")).exists());
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_survey_after_the_meeting_and_the_polls_table() {
    let (port, dir, run) = server();
    let form = json!({ "title": "How was it?", "questions": [{ "kind": "rating", "text": "Stars", "required": true }, { "kind": "choice", "text": "Again?", "options": ["Yes", "No"] }, { "kind": "text", "text": "Words" }] });
    let (mut host, code, key) = meeting(port, json!({ "survey": form }));
    let (mut bob, _) = guest(port, &code, "Bob");
    let (mut eve, _) = guest(port, &code, "Eve");
    host.send(json!({ "t": "poll", "action": "create", "question": "Lunch?", "options": ["Soup", "=Bread"], "launch": true }));
    let m = bob.expect_where(|v| v["t"] == "meeting" && v["m"]["polls"][0]["state"] == "open");
    bob.send(json!({ "t": "poll", "action": "vote", "id": m["m"]["polls"][0]["id"], "choices": [1] }));
    host.expect_where(|v| v["t"] == "meeting" && v["m"]["polls"][0]["voters"] == 1);
    bob.send(json!({ "t": "poll", "action": "export" }));
    assert_eq!(bob.expect("error")["code"], "host.only");
    host.send(json!({ "t": "poll", "action": "export" }));
    let csv = host.expect("pollCsv")["csv"].as_str().unwrap().to_string();
    assert!(csv.contains("1,Lunch?,'=Bread,1,100") && csv.contains("1,Bob,'=Bread"), "{csv}");
    bob.send(json!({ "t": "leave" }));
    let survey = bob.expect("survey");
    assert_eq!(survey["form"]["questions"].as_array().unwrap().len(), 3);
    host.send(json!({ "t": "end" }));
    let late = eve.expect("survey");
    bob.send(json!({ "t": "surveyAnswer", "ticket": survey["ticket"], "values": { "2": [0] } }));
    assert_eq!(bob.expect("error")["code"], "survey.incomplete");
    bob.send(json!({ "t": "surveyAnswer", "ticket": survey["ticket"], "values": { "1": 4, "2": [0], "3": "Good" } }));
    bob.expect("surveyThanks");
    eve.send(json!({ "t": "surveyAnswer", "ticket": late["ticket"], "anonymous": true, "values": { "1": 5 } }));
    eve.expect("surveyThanks");
    eve.send(json!({ "t": "surveyResults", "code": code }));
    assert_eq!(eve.expect("error")["code"], "host.only");
    host.send(json!({ "t": "surveyResults", "code": code, "hostKey": key }));
    let r = host.expect("surveyResults");
    let csv = r["runs"][0]["csv"].as_str().unwrap();
    assert!(csv.starts_with("name,time,Stars,Again?,Words\nBob,") && csv.contains(",4,Yes,Good\n,"), "{csv}");
    assert!(!host.drain().iter().any(|v| v["t"] == "survey"), "the host is not asked");
    let hist = admin_call(&run, "history", json!({}));
    assert_eq!(hist[0]["hasPolls"], true);
    assert!(admin_call(&run, "polls", json!({ "code": code })).as_str().unwrap().contains("Lunch?"));
    assert_eq!(admin_call(&run, "surveys", json!({}))[0]["answers"].as_array().unwrap().len(), 2);
    host.send(json!({ "t": "surveyResults", "code": code, "hostKey": key, "delete": r["runs"][0]["id"] }));
    host.expect_where(|v| v["t"] == "surveyResults" && v["runs"].as_array().unwrap().is_empty() || v["t"] == "error");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn questions_slides_sign_language_and_a_recordings_captions() {
    let (port, dir, run) = server();
    let (mut host, code, key) = meeting(port, json!({}));
    let host_id = run.hub.state.lock().unwrap().meetings[&code].host().unwrap().id;
    let (mut bob, bob_id) = guest(port, &code, "Bob");
    // A cloud recording: an empty WebM head is enough for its times.
    host.send(json!({ "t": "media", "action": "start", "record": true }));
    let sid = host.expect_where(|v| v["t"] == "media" && v["action"] == "started")["sid"].clone();
    std::thread::sleep(Duration::from_millis(30));
    bob.send(json!({ "t": "caption", "text": "The budget is five million", "final": true }));
    host.expect("caption");
    host.send(json!({ "t": "host", "action": "chapter", "title": "Budget" }));
    host.expect_where(|v| v["t"] == "meeting" && v["m"]["chapters"].as_array().is_some_and(|c| c.iter().any(|x| x[1] == "Budget")));
    bob.send(json!({ "t": "ask", "n": 7, "text": "What was said about the budget?", "lang": "en" }));
    let a = bob.expect("answer");
    assert_eq!((a["n"].as_u64(), a["engine"].as_str()), (Some(7), Some("builtin")));
    assert!(a["text"].as_str().unwrap().contains("**Bob** (0 min): The budget is five million"), "{a}");
    // Slides: asked, refused while nothing is shared, granted, turned, taken back.
    bob.send(json!({ "t": "slides", "op": "request", "to": host_id }));
    assert_eq!(bob.expect("error")["code"], "slides.noShare");
    host.send(json!({ "t": "state", "screen": true }));
    bob.expect_where(|v| v["t"] == "participant" && v["p"]["screen"] == true);
    bob.send(json!({ "t": "slides", "op": "next", "to": host_id }));
    assert_eq!(bob.expect("error")["code"], "slides.notAllowed");
    bob.send(json!({ "t": "slides", "op": "request", "to": host_id }));
    assert_eq!(host.expect("slides")["from"], bob_id);
    host.send(json!({ "t": "slides", "op": "grant", "to": bob_id }));
    bob.expect_where(|v| v["t"] == "meeting" && v["m"]["slides"] == json!([[host_id, bob_id]]));
    bob.send(json!({ "t": "slides", "op": "next", "to": host_id }));
    assert_eq!(host.expect("slides")["op"], "next");
    host.send(json!({ "t": "state", "screen": false }));
    bob.expect_where(|v| v["t"] == "meeting" && v["m"]["slides"] == json!([]));
    // Sign language: a host names the interpreter; who leaves is not one any more.
    bob.send(json!({ "t": "host", "action": "sign", "ids": [bob_id] }));
    assert_eq!(bob.expect("error")["code"], "host.only");
    host.send(json!({ "t": "host", "action": "sign", "ids": [bob_id, 9999] }));
    bob.expect_where(|v| v["t"] == "notice" && v["key"] == "notice.signInterpreter");
    host.expect_where(|v| v["t"] == "meeting" && v["m"]["sign"] == json!([bob_id]));
    bob.send(json!({ "t": "leave" }));
    host.expect_where(|v| v["t"] == "meeting" && v["m"]["sign"] == json!([]));
    host.send(json!({ "t": "media", "action": "stop", "sid": sid }));
    host.expect_where(|v| v["t"] == "media" && v["action"] == "stopped");
    host.send(json!({ "t": "cloudList", "meetings": [{ "code": code, "hostKey": key }] }));
    let item = host.expect("cloudList")["items"][0].clone();
    let get = |k: &str| { let (s, h, b) = http(port, "GET", item[k].as_str().unwrap(), "", b""); assert_eq!(s, 200, "{k}: {h}"); String::from_utf8(b).unwrap() };
    assert!(get("srtUrl").contains("Bob: The budget is five million") && get("srtUrl").starts_with("1\r\n00:00:00,"));
    assert!(get("vttUrl").starts_with("WEBVTT\n\n") && get("vttUrl").contains("<v Bob>The budget"));
    assert!(get("chaptersUrl").starts_with("0:00:00 ") && get("chaptersUrl").contains(" 화면 공유 · Screen share — Host"), "{}", get("chaptersUrl"));
    assert!(get("chaptersVttUrl").contains(" --> "));
    assert_eq!(http(port, "GET", &item["srtUrl"].as_str().unwrap().replace("key=", "key=x"), "", b"").0, 404);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn two_step_sign_in_of_people_and_of_the_console() {
    let (port, dir, run) = server();
    let (mut w, _) = Ws::hello(port, "Kim");
    let sign = |code: &str| json!({ "t": "account", "op": "signIn", "login": "kim@example.com", "password": "longenough", "code": code });
    w.send(json!({ "t": "account", "op": "signUp", "email": "kim@example.com", "name": "Kim", "password": "longenough" }));
    w.expect("account");
    w.send(json!({ "t": "account", "op": "totpStart" }));
    let start = w.expect_where(|v| v["op"] == "totp");
    let secret = start["secret"].as_str().unwrap().to_string();
    assert!(start["uri"].as_str().unwrap().starts_with("otpauth://totp/"));
    w.send(json!({ "t": "account", "op": "totpOn", "code": "000000x" }));
    assert_eq!(w.expect("error")["code"], "account.wrongCode");
    w.send(json!({ "t": "account", "op": "totpOn", "code": code_of(&secret) }));
    let on = w.expect_where(|v| v["op"] == "totpOn");
    assert_eq!(on["recovery"].as_array().unwrap().len(), 10);
    assert_eq!(w.expect_where(|v| v["op"] == "signedIn")["me"]["twoFactor"], true);
    // Elsewhere: the password alone is not enough; a recovery code works once.
    let (mut x, _) = Ws::hello(port, "Kim");
    x.send(sign(""));
    assert_eq!(x.expect("error")["code"], "account.codeNeeded");
    let spare = on["recovery"][0].as_str().unwrap();
    x.send(sign(spare));
    assert_eq!(x.expect("account")["op"], "signedIn");
    x.send(sign(spare));
    assert_eq!(x.expect("error")["code"], "account.wrongCode");
    let user = admin_call(&run, "users", json!({}))[0].clone();
    assert!(!user.to_string().contains(&secret));
    admin_call(&run, "resetTwoFactor", json!({ "id": user["id"] }));
    x.send(sign(""));
    assert_eq!(x.expect("account")["op"], "signedIn");
    // The server asks for it: no meeting before it is on.
    admin_call(&run, "setConfig", json!({ "twoFactor": "required" }));
    x.send(json!({ "t": "create", "title": "No" }));
    assert_eq!(x.expect("error")["code"], "account.twoFactorNeeded");
    // The console's own.
    admin_call(&run, "setConfig", json!({ "adminPassword": "console-pw" }));
    let secret = admin_call(&run, "adminTotpStart", json!({}))["secret"].as_str().unwrap().to_string();
    let code = code_of(&secret);
    let codes = admin_call(&run, "adminTotpOn", json!({ "code": code }))["recovery"].clone();
    let login = |code: &str| { let (s, _, b) = http(port, "POST", "/api/admin/login", "Content-Type: application/json\r\n", json!({ "user": "admin", "password": "console-pw", "code": code }).to_string().as_bytes()); (s, json_of(&b)) };
    assert_eq!(login("").1["error"], "admin.codeNeeded");
    assert_eq!(login("123").1["error"], "admin.wrongCode");
    assert_eq!(login(codes[0].as_str().unwrap()).0, 200);
    assert_eq!(admin::call(&run.hub, "checkAdmin", &json!({ "user": "admin", "password": "console-pw" }), "test").unwrap_err(), "admin.codeNeeded");
    let cfg = admin_call(&run, "config", json!({}));
    assert!(cfg["adminTwoFactorOn"] == true && !cfg.to_string().contains(&secret));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_groups_policy_holds_in_its_meetings() {
    let (port, dir, run) = server();
    let user = admin_call(&run, "addUser", json!({ "login": "lee", "name": "Lee", "password": "longenough", "role": "user" }));
    let group = admin_call(&run, "saveGroup", json!({ "name": "Students", "members": [user["id"], "nobody"], "policy": { "settings": { "chat": "hosts", "waitingRoom": false }, "cloudRecord": false, "dialOut": false, "maxPeople": 2 } }));
    assert_eq!(group["members"], json!([user["id"]]));
    assert_eq!(admin::call(&run.hub, "saveGroup", &json!({ "name": "students" }), "t").unwrap_err(), "group.exists");
    let (mut lee, _) = Ws::hello(port, "Lee");
    lee.send(json!({ "t": "account", "op": "signIn", "login": "lee", "password": "longenough" }));
    lee.expect("account");
    lee.send(json!({ "t": "create", "title": "Class", "settings": { "chat": "all" } }));
    let j = lee.expect("joined");
    let code = j["meeting"]["code"].as_str().unwrap().to_string();
    assert_eq!(j["meeting"]["settings"]["chat"], "hosts");
    assert_eq!(j["meeting"]["policy"]["locked"], json!(["chat", "waitingRoom"]));
    for (msg, want) in [
        (json!({ "t": "host", "action": "set", "key": "chat", "value": "all" }), "policy.locked"),
        (json!({ "t": "media", "action": "start", "record": true }), "policy.off"),
        (json!({ "t": "host", "action": "dialOut", "number": "100" }), "policy.off"),
    ] {
        lee.send(msg);
        assert_eq!(lee.expect("error")["code"], want);
    }
    let _second = guest(port, &code, "Bob");
    let (mut third, _) = Ws::hello(port, "Eve");
    third.send(json!({ "t": "join", "code": code }));
    assert_eq!(third.expect("error")["code"], "meeting.full");
    admin_call(&run, "saveGroup", json!({ "id": group["id"], "policy": { "create": false } }));
    lee.send(json!({ "t": "schedule", "title": "Later", "start": 1 }));
    assert_eq!(lee.expect("error")["code"], "policy.off");
    admin_call(&run, "deleteGroup", json!({ "id": group["id"] }));
    lee.send(json!({ "t": "schedule", "title": "Later", "start": 1 }));
    lee.expect("scheduled");
    let _ = std::fs::remove_dir_all(dir);
}

/// A directory with one person, kim, whose password is "dir-password".
fn directory() -> String {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("ldap://127.0.0.1:{}", l.local_addr().unwrap().port());
    std::thread::spawn(move || {
        for s in l.incoming() {
            let Ok(mut s) = s else { return };
            std::thread::spawn(move || {
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                loop {
                    let n = s.read(&mut chunk).unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    while let Some((_, body, rest)) = read_tlv(&buf) {
                        let (body, left) = (body.to_vec(), rest.len());
                        buf.drain(..buf.len() - left);
                        let c = children(&body);
                        let mut say = |op: Vec<u8>| { let mut b = tlv(2, &c[0].1); b.extend(op); s.write_all(&tlv(0x30, &b)).unwrap() };
                        let done = |tag: u8, code: u8| { let mut b = tlv(10, &[code]); b.extend(tlv(4, b"")); b.extend(tlv(4, b"")); tlv(tag, &b) };
                        match c[1].0 {
                            0x60 => {
                                let p = children(&c[1].1);
                                let right = matches!((p[1].1.as_slice(), p[2].1.as_slice()), (b"cn=svc,dc=org", b"svc") | (b"uid=kim,dc=org", b"dir-password"));
                                say(done(0x61, if right { 0 } else { 49 }));
                            }
                            0x63 => {
                                if c[1].1.windows(3).any(|w| w == b"kim") {
                                    let attr = |k: &str, v: &str| { let mut b = tlv(4, k.as_bytes()); b.extend(tlv(0x31, &tlv(4, v.as_bytes()))); tlv(0x30, &b) };
                                    let attrs: Vec<u8> = [attr("uid", "Kim"), attr("displayName", "Kim Directory"), attr("mail", "Kim@Org.example"), attr("memberOf", "CN=Staff,OU=Groups,DC=org")].concat();
                                    let mut b = tlv(4, b"uid=kim,dc=org");
                                    b.extend(tlv(0x30, &attrs));
                                    say(tlv(0x64, &b));
                                }
                                say(done(0x65, 0));
                            }
                            _ => return,
                        }
                    }
                }
            });
        }
    });
    url
}

#[test]
fn people_of_the_directory_sign_in_with_its_password() {
    let (port, dir, run) = server();
    let staff = admin_call(&run, "saveGroup", json!({ "name": "staff", "followLdap": true }));
    admin_call(&run, "setConfig", json!({ "ldapUrl": directory(), "ldapStarttls": false, "ldapBindDn": "cn=svc,dc=org", "ldapBindPassword": "svc", "ldapBase": "dc=org" }));
    let found = admin_call(&run, "testLdap", json!({ "login": "kim" }));
    assert_eq!((found["found"]["email"].as_str(), found["found"]["groups"][0].as_str()), (Some("kim@org.example"), Some("Staff")));
    assert!(!admin_call(&run, "config", json!({})).to_string().contains("\"svc\""), "the service password is not shown");
    // Someone had signed up with that address before: the directory decides who it is from now on.
    let (mut other, _) = Ws::hello(port, "Other");
    other.send(json!({ "t": "account", "op": "signUp", "email": "kim@org.example", "name": "Not Kim", "password": "longenough" }));
    let token = other.expect("account")["token"].clone();
    let (mut kim, _) = Ws::hello(port, "Kim");
    let sign = |p: &str| json!({ "t": "account", "op": "signIn", "login": "kim", "password": p });
    kim.send(sign("wrong"));
    assert_eq!(kim.expect("error")["code"], "account.wrong");
    kim.send(sign("dir-password"));
    let me = kim.expect("account")["me"].clone();
    assert_eq!((me["name"].as_str(), me["directory"].as_bool(), me["hasPassword"].as_bool()), (Some("Kim Directory"), Some(true), Some(false)));
    other.send(json!({ "t": "account", "op": "resume", "token": token }));
    assert_eq!(other.expect("error")["code"], "account.expired");
    other.send(json!({ "t": "account", "op": "signIn", "login": "kim@org.example", "password": "longenough" }));
    assert_eq!(other.expect("error")["code"], "account.wrong");
    kim.send(json!({ "t": "account", "op": "password", "old": "", "new": "longenough" }));
    assert_eq!(kim.expect("error")["code"], "account.directoryPassword");
    let groups = admin_call(&run, "groups", json!({}));
    assert_eq!((groups[0]["id"].as_str(), groups[0]["members"][0].as_str()), (staff["id"].as_str(), me["id"].as_str()), "in the group that follows the directory's");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn the_identity_service_keeps_the_accounts() {
    let (port, dir, run) = server();
    let call = |token: &str, method: &str, path: &str, body: Value| {
        let text = if body.is_null() { String::new() } else { body.to_string() };
        let (s, _, b) = http(port, method, &format!("/scim/v2{path}"), &format!("Authorization: Bearer {token}\r\nContent-Type: application/scim+json\r\n"), text.as_bytes());
        (s, json_of(&b))
    };
    assert_eq!(call("", "GET", "/Users", Value::Null).0, 401, "off until the console makes a token");
    let token = admin_call(&run, "createScimToken", json!({}))["token"].as_str().unwrap().to_string();
    let (s, u) = call(&token, "POST", "/Users", json!({ "userName": "han@org.example", "externalId": "x1", "name": { "givenName": "Han", "familyName": "Lee" }, "active": true }));
    assert_eq!((s, u["displayName"].as_str()), (201, Some("Han Lee")));
    let id = u["id"].as_str().unwrap().to_string();
    assert_eq!(call(&token, "POST", "/Users", json!({ "userName": "han@org.example" })).0, 409);
    assert_eq!(call(&token, "GET", "/Users?filter=userName%20eq%20%22han@org.example%22", Value::Null).1["totalResults"], 1);
    let (s, g) = call(&token, "POST", "/Groups", json!({ "displayName": "Sales", "members": [{ "value": id }] }));
    assert_eq!((s, g["members"][0]["display"].as_str()), (201, Some("Han Lee")));
    let (s, u) = call(&token, "PATCH", &format!("/Users/{id}"), json!({ "Operations": [{ "op": "Replace", "path": "active", "value": "False" }] }));
    assert_eq!((s, u["active"].as_bool()), (200, Some(false)));
    assert_eq!(call(&token, "DELETE", &format!("/Users/{id}"), Value::Null).0, 204);
    assert_eq!(call(&token, "GET", &format!("/Groups/{}", g["id"].as_str().unwrap()), Value::Null).1["members"], json!([]));
    admin_call(&run, "deleteScimToken", json!({}));
    assert_eq!(call(&token, "GET", "/Users", Value::Null).0, 401);
    let _ = std::fs::remove_dir_all(dir);
}
