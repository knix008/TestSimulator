//! Many people, departments, administrators, logs: and what our own terminals exchange in one go.
use serde_json::{json, Value};
use station::Fail;
use std::collections::HashMap;
use std::sync::Arc;
use terminal::device::{Device, Keep, Link};
use terminal::store::Store;

mod site;
use site::{until, why, House, Site};

const JPEG: &str = "/9j/2wAAAAAA/9k=";
fn person(s: &Site, pin: &str) -> Value { s.get("people").as_array().unwrap().iter().find(|p| p["pin"] == pin).cloned().unwrap_or_default() }
fn sign_in(s: &Site, name: &str, password: &str) -> String { s.s.api("POST", "login", &HashMap::new(), &json!({ "name": name, "password": password }), "").unwrap()["token"].as_str().unwrap().into() }

#[test]
fn a_file_adds_changes_and_says_what_was_wrong() {
    let h = House::new(1);
    let s = &h.s;
    let file = "번호,이름,부서,직위,카드,출입 그룹,종료일,사용\n1,P1,본사/연구소/1팀,책임,7001,G,2030.1.5,1\n20,\"박, 서연\",본사/연구소,선임,7020,G,,1\n21,카드가 같음,,,7002,,,\n20,두 번,,,,,,\n22,그룹 없음,,,,없는 그룹,,\nx,번호 아님,,,,,,\n";
    let trial = s.post("people/bulk", json!({ "text": file, "dry": true }));
    assert_eq!((trial["added"].as_i64(), trial["changed"].as_i64(), trial["refused"].as_array().unwrap().len()), (Some(1), Some(1), 4));
    assert_eq!((s.get("people").as_array().unwrap().len(), s.get("departments")), (3, json!([])), "a trial leaves nothing");
    let r = s.post("people/bulk", json!({ "text": file }));
    assert_eq!(r, trial);
    assert_eq!(r["refused"].as_array().unwrap().iter().map(|x| x["why"].as_str().unwrap()).collect::<Vec<_>>(), ["card-taken", "pin-twice", "group-unknown", "pin"]);
    let p = person(s, "1");
    assert_eq!((p["department"].as_str(), p["title"].as_str(), p["ends"].as_str(), p["groups"][0].as_i64()), (Some("본사/연구소/1팀"), Some("책임"), Some("2030-01-05"), Some(h.group)));
    // What a file does not say stays; what is the same is not touched.
    let r = s.post("people/bulk", json!({ "text": "pin,title\n1,책임\n20,수석\n", "mode": "update" }));
    assert_eq!((r["changed"].as_i64(), r["same"].as_i64(), person(s, "20")["card"].as_str()), (Some(1), Some(1), Some("7020")));
    // Out and in again: nothing changes.
    let f = s.post("people/export", json!({ "format": "csv" }));
    assert!(f["text"].as_str().unwrap().contains("20,\"박, 서연\",본사/연구소,수석,7020,G,,,1"));
    let n = s.get("people").as_array().unwrap().len();
    let r = s.post("people/bulk", json!({ "text": f["text"] }));
    assert_eq!((r["same"].as_u64(), r["refused"].clone()), (Some(n as u64), json!([])));
    // Whoever is missing in the file may not come in any more, when that is wanted.
    h.settled();
    assert_eq!(h.tap(2, 1), 0);
    assert_eq!(s.post("people/bulk", json!({ "text": "pin\n1\n20", "missing": "stop" }))["stopped"], 2);
    h.settled();
    assert_eq!((h.tap(2, 1), h.tap(1, 1)), (27, 0));
    for (t, w) in [("", "file-columns"), ("name\nA", "file-columns"), ("[1]", "file-unread"), ("pin,name\n", "file-empty")] { assert_eq!(why(s.call("POST", "people/bulk", json!({ "text": t }))), w) }
}

#[test]
fn departments_of_any_depth() {
    let s = Site::new();
    let make = |parent: i64, name: &str, kind: &str| s.post("departments", json!({ "parent": parent, "name": name, "kind": kind }))["id"].as_i64().unwrap();
    let head = make(0, "Head office", "HQ");
    let lab = make(head, "Laboratory", "Division");
    let team = make(lab, "Team 1", "Team");
    s.post("people", json!({ "pin": "1", "name": "A", "department": "Head office/Laboratory/Team 1" }));
    s.post("people", json!({ "pin": "2", "name": "B", "department": " Head office / Laboratory2 " }));
    let path = |id: i64| s.get("departments").as_array().unwrap().iter().find(|d| d["id"] == id).unwrap().clone();
    assert_eq!((path(head)["total"].as_i64(), path(lab)["total"].as_i64(), path(lab)["people"].as_i64()), (Some(2), Some(1), Some(0)));
    // A department made by writing it; another name, another place: its people go along.
    assert_eq!(s.get("departments").as_array().unwrap().len(), 4);
    s.call("PUT", &format!("departments/{lab}"), json!({ "name": "Research", "kind": "Division", "parent": 0 })).unwrap();
    assert_eq!((person(&s, "1")["department"].as_str(), person(&s, "2")["department"].as_str()), (Some("Research/Team 1"), Some("Head office/Laboratory2")));
    assert_eq!(why(s.call("PUT", &format!("departments/{lab}"), json!({ "name": "Research", "parent": team }))), "department-loop");
    assert_eq!(why(s.call("POST", "departments", json!({ "parent": lab, "name": "Team 1" }))), "name-taken");
    assert_eq!(why(s.call("POST", "departments", json!({ "name": "a/b" }))), "department-name");
    s.post("people/move", json!({ "ids": [person(&s, "2")["id"]], "department": "Research/Team 1" }));
    s.call("DELETE", &format!("departments/{team}"), Value::Null).unwrap();
    assert_eq!((person(&s, "1")["department"].as_str(), person(&s, "2")["department"].as_str()), (Some("Research"), Some("Research")));
}

#[test]
fn one_administrator_is_the_master() {
    let s = Site::new();
    assert_eq!(s.get("me")["master"], true);
    for (n, r) in [("second", "admin"), ("third", "admin"), ("guard", "viewer")] { s.post("operators", json!({ "name": n, "password": "long enough", "role": r })); }
    let id = |n: &str| s.get("operators").as_array().unwrap().iter().find(|o| o["name"] == n).unwrap()["id"].as_i64().unwrap();
    let second = sign_in(&s, "second", "long enough");
    let as_second = |m: &str, p: &str, b: Value| -> Result<Value, Fail> { s.s.api(m, p, &HashMap::new(), &b, &second) };
    // An administrator like the others: everything, but not over administrators.
    assert_eq!(as_second("GET", "me", Value::Null).unwrap()["master"], false);
    as_second("POST", "operators", json!({ "name": "desk", "password": "long enough", "role": "operator" })).unwrap();
    for (m, p, b) in [("POST", "operators".to_string(), json!({ "name": "x", "password": "long enough", "role": "admin" })), ("PUT", format!("operators/{}", id("third")), json!({ "name": "third", "role": "viewer" })), ("PUT", format!("operators/{}", id("guard")), json!({ "name": "guard", "role": "admin" })),
        ("PUT", format!("operators/{}", id("admin")), json!({ "name": "admin", "password": "taken over", "role": "admin" })), ("DELETE", format!("operators/{}", id("third")), Value::Null), ("DELETE", format!("operators/{}", id("admin")), Value::Null), ("POST", format!("operators/{}/master", id("second")), Value::Null)] {
        assert_eq!(why(as_second(m, &p, b)), "master-only", "{m} {p}");
    }
    // Handed over: one at any time.
    assert_eq!(why(s.call("POST", &format!("operators/{}/master", id("guard")), Value::Null)), "master-admin");
    s.post(&format!("operators/{}/master", id("second")), Value::Null);
    assert_eq!((s.get("me")["master"].clone(), s.get("operators").as_array().unwrap().iter().filter(|o| o["master"] == true).count()), (json!(false), 1));
    as_second("DELETE", &format!("operators/{}", id("third")), Value::Null).unwrap();
    assert_eq!(why(s.call("DELETE", &format!("operators/{}", id("second")), Value::Null)), "master-only");
}

#[test]
fn the_audit_log_is_searched_exported_and_filed() {
    let s = Site::new();
    s.post("people", json!({ "pin": "1", "name": "A" }));
    s.call("PUT", &format!("people/{}", person(&s, "1")["id"]), json!({ "pin": "1", "name": "A", "card": "55" })).unwrap();
    assert!(s.s.api("POST", "login", &HashMap::new(), &json!({ "name": "admin", "password": "no" }), "").is_err());
    let one = s.get("audit?what=person-saved");
    assert_eq!((one.as_array().unwrap().len(), one[0]["detail"].as_str()), (2, Some("1 (card)")));
    let about = s.get("audit/about?text=card");
    assert!(about["total"] == 1 && about["what"].as_array().unwrap().contains(&json!("sign-in-failed")) && about["who"].as_array().unwrap().contains(&json!("admin")));
    assert_eq!(s.post("audit/export", json!({ "what": "person-saved" })).as_array().unwrap().len(), 2);
    assert_eq!(s.get("audit?most=1")[0]["action"], "audit-exported");
    // As files, in a folder of one's own.
    let d = tempfile::tempdir().unwrap();
    assert_eq!(why(s.call("PUT", "logfiles", json!({ "on": true, "folder": "not/absolute" }))), "log-folder");
    let v = s.call("PUT", "logfiles", json!({ "on": true, "folder": d.path(), "minutes": 1, "megabytes": 1, "keep": 5, "kinds": ["audit"] })).unwrap();
    assert_eq!((v["minutes"].as_i64(), v["megabytes"].as_i64(), v["keep"].as_i64()), (Some(1), Some(1), Some(5)));
    until("the file", || s.get("logfiles")["count"] == 1);
    s.post("people", json!({ "pin": "2", "name": "B" }));
    s.post("logfiles/write", Value::Null);
    let f = std::fs::read_dir(d.path()).unwrap().flatten().next().unwrap().path();
    let text = std::fs::read_to_string(f).unwrap();
    assert_eq!((text.matches("person-saved").count(), text.matches("2 (new)").count()), (3, 1), "{text}");
}

/// A face terminal with a database: everybody comes to it in one go, faces come back, its log too.
#[test]
fn everybody_in_one_go_and_back() {
    let s = Site::new();
    let d = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(&d.path().join("terminal.db"), Arc::new(net::vault::Vault::open(&d.path().join("k")).unwrap())).unwrap());
    let read: Box<dyn Fn(&[u8]) -> Option<Vec<f32>> + Send + Sync> = Box::new(|_| None);
    let t = Device::new("FACE1", "Face terminal", Some(&format!("http://127.0.0.1:{}", s.port)), 1, Keep { read: Some(read), ..Keep::stored(store).unwrap() });
    // Alone: somebody is registered and comes; the server hears of it later.
    t.register("5001", "Lee", vec![0.6, 0.8], &[0xff, 0xd8, 0xff, 0xd9]);
    t.record(terminal::journal::ADMIN, "registered", "5001", "");
    assert_eq!(t.seen("5001", 1, "15"), 0);
    t.clone().run();
    until("waiting", || t.link() == Link::Waiting);
    s.post("devices/FACE1/approve", Value::Null);
    until("the person", || person(&s, "5001")["face"] == 1);
    let lee = person(&s, "5001");
    until("the log", || s.get("logs?what=visit").as_array().unwrap().len() == 1);
    let all = s.get("logs?who=FACE1").to_string();
    assert!(all.contains("registered") && all.contains("server-on") && all.contains("Lee"));
    // 900 people with card, PIN, rights and face: one command.
    let door = s.get("doors")[0]["id"].clone();
    let g = s.post("groups", json!({ "name": "G", "doors": [{ "door": door, "schedule": 1 }] }))["id"].clone();
    let rows: Vec<Value> = (1..=900).map(|i| json!({ "pin": i.to_string(), "name": format!("P{i}"), "card": (10_000 + i).to_string(), "department": format!("A/B{}", i % 7), "groups": [g], "consent": true, "photo": JPEG, "print": terminal::words::print_text(&[i as f32, 1.0]) })).collect();
    let r = s.post("people/bulk", json!({ "rows": rows }));
    assert_eq!((r["added"].as_i64(), r["refused"].clone()), (Some(900), json!([])));
    until("everybody", || t.memory().users.len() == 901);
    let m = t.memory().clone();
    assert_eq!((t.decide("900", 1), m.faces["900"].clone(), m.faces.contains_key("5001")), (0, vec![900.0, 1.0], true));
    assert!(s.get("devices/FACE1/commands").as_array().unwrap().iter().filter(|c| c["topic"] == "everybody").count() <= 2);
    // One more, alone: as a usual command, with the numbers of the face.
    s.call("PUT", &format!("people/{}", lee["id"]), json!({ "pin": "5001", "name": "Lee", "groups": [g], "consent": true })).unwrap();
    until("the right", || t.decide("5001", 1) == 0);
    assert_eq!(t.memory().faces["5001"], [0.6, 0.8]);
    // A face made better there, asked for from here.
    t.memory().faces.insert("7".into(), vec![0.5, 0.5]);
    s.post("devices/FACE1/collect", Value::Null);
    until("the numbers", || s.get("audit?what=print-from-terminal").as_array().unwrap().len() == 1);
    let out = s.post("people/export", json!({ "format": "json", "faces": true, "ids": [person(&s, "7")["id"]] }));
    assert!(out["text"].as_str().unwrap().contains(&terminal::words::print_text(&[0.5, 0.5])));
    // Consent taken back: here and there nothing of the face is left.
    s.call("PUT", &format!("people/{}", person(&s, "7")["id"]), json!({ "pin": "7", "name": "P7", "groups": [g], "consent": false })).unwrap();
    until("forgotten", || !t.memory().faces.contains_key("7"));
    assert_eq!(person(&s, "7")["face"], 0);
    t.end();
}

#[test]
fn a_new_terminal_gets_who_was_registered_at_another() {
    let s = Site::new();
    let server = format!("http://127.0.0.1:{}", s.port);
    let gate = |sn: &str| { let read: Box<dyn Fn(&[u8]) -> Option<Vec<f32>> + Send + Sync> = Box::new(|_| None); Device::new(sn, sn, Some(&server), 1, Keep { read: Some(read), save: Some(Box::new(|_| {})), ..Keep::default() }) };
    let jpeg = [0xffu8, 0xd8, 0xff, 0xd9];
    // Two terminals, two people, one number: both are at the server afterwards.
    let (a, b) = (gate("FACE1"), gate("FACE2"));
    a.register("5001", "Lee", vec![0.6, 0.8], &jpeg);
    a.clone().run();
    until("a waits", || a.link() == Link::Waiting);
    s.post("devices/FACE1/approve", Value::Null);
    until("Lee", || person(&s, "5001")["face"] == 1);
    b.register("5001", "Kim", vec![0.8, 0.6], &jpeg);
    b.clone().run();
    until("b waits", || b.link() == Link::Waiting);
    s.post("devices/FACE2/approve", Value::Null);
    until("Kim", || person(&s, "5002")["face"] == 1);
    assert_eq!((person(&s, "5001")["name"].as_str(), person(&s, "5002")["name"].as_str()), (Some("Lee"), Some("Kim")));
    until("the other number", || b.memory().users.contains_key("5002"));
    let now = { let m = b.memory(); (m.users.contains_key("5001"), m.faces["5002"].clone(), m.own.contains("5002")) };
    assert_eq!(now, (false, vec![0.8, 0.6], true));
    // A third one, new: with everybody, their faces and the right to enter.
    let c = gate("FACE3");
    c.clone().run();
    until("c waits", || c.link() == Link::Waiting);
    s.post("devices/FACE3/approve", json!({ "people": "all", "name": "Everybody at FACE3" }));
    until("both", || c.memory().faces.len() == 2);
    assert_eq!((c.decide("5001", 1), c.decide("5002", 1), c.memory().faces["5001"].clone()), (0, 0, vec![0.6, 0.8]));
    // One without anybody, and later the people of a group; asking twice changes nothing.
    let d = gate("FACE4");
    d.clone().run();
    until("d waits", || d.link() == Link::Waiting);
    s.post("devices/FACE4/approve", Value::Null);
    let g = s.post("groups", json!({ "name": "G", "doors": [] }))["id"].clone();
    s.call("PUT", &format!("people/{}", person(&s, "5001")["id"]), json!({ "pin": "5001", "name": "Lee", "groups": [g], "consent": true })).unwrap();
    for _ in 0..2 { assert_eq!(s.post("devices/FACE4/people", json!({ "people": "groups", "groups": [g] }))["people"], 1); }
    until("Lee there", || d.decide("5001", 1) == 0);
    assert_eq!((d.decide("5002", 1), s.call("POST", "devices/FACE4/people", json!({ "people": "groups", "groups": [999] })).is_err()), (27, true));
    // Who may not change access cannot do it this way either.
    s.post("operators", json!({ "name": "Tech", "password": "tech-password-1", "role": "custom", "rights": { "devices": 2 } }));
    let t = sign_in(&s, "Tech", "tech-password-1");
    let r = s.s.api("POST", "devices/FACE4/people", &HashMap::new(), &json!({ "people": "groups", "groups": [g] }), &t);
    assert!(matches!(r, Err(Fail(403, _))));
    for x in [a, b, c, d] { x.end() }
}
