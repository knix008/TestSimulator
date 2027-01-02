//! How doors stand, several ways of showing who one is, guards, lost cards, passes, plans, rules
//! and what they send, the company's directory, and accounts with rights of their own.
use net::http::Response;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::Duration;
mod site;
use site::{other_system, until, why, House, Site};

impl House {
    fn rule(&self, door: usize, rule: Value) -> Result<Value, station::Fail> {
        let r = self.s.call("PUT", &format!("doors/{}", self.doors[door - 1]), json!({ "name": format!("D{door}"), "seconds": 3, "camera": 0, "rule": rule }));
        if r.is_ok() { self.settled() }
        r
    }
    fn by(&self, pin: i64, door: usize, way: &str) -> i64 { self.s.post("tap", json!({ "sn": self.sn, "pin": pin.to_string(), "door": door, "way": way }))["event"].as_i64().unwrap() }
    fn door(&self, n: usize) -> Value { self.s.get("doors")[n - 1].clone() }
    /// Every day from `from` to `to`.
    fn times(&self, name: &str, from: &str, to: &str) -> i64 { self.s.post("schedules", json!({ "name": name, "days": vec![json!([[from, to]]); 7] }))["id"].as_i64().unwrap() }
    fn codes(&self) -> Vec<i64> { self.s.get("events")["rows"].as_array().unwrap().iter().map(|e| e["event"].as_i64().unwrap()).collect() }
}

#[test]
fn a_locked_door_lets_nobody_in() {
    let h = House::new(2);
    h.s.post("lockdown", json!({ "on": true, "doors": [h.doors[0]] }));
    h.settled();
    assert_eq!((h.tap(1, 1), h.tap(1, 2)), (903, 0));
    assert_eq!((h.door(1)["mode"].clone(), h.door(2)["mode"].clone()), (json!("lock"), json!("")));
    assert!(h.codes().contains(&923));
    // All of them, and free again.
    h.s.post("lockdown", json!({ "on": true }));
    h.settled();
    assert_eq!((h.tap(1, 1), h.tap(1, 2)), (903, 903));
    h.s.post("lockdown", json!({ "on": false }));
    h.settled();
    assert_eq!((h.tap(1, 1), h.tap(1, 2)), (0, 0));
    // A fire opens what is locked.
    let z = h.zone("fire", json!({ "doors": [h.doors[0]] }));
    h.s.post("lockdown", json!({ "on": true }));
    h.s.post(&format!("zones/{z}/alarm"), json!({ "on": true }));
    assert_eq!((h.door(1)["mode"].clone(), h.door(1)["held"].clone()), (json!("fire"), json!(1)));
    h.s.post(&format!("zones/{z}/alarm"), json!({ "on": false }));
    assert_eq!((h.door(1)["mode"].clone(), h.door(1)["held"].clone()), (json!("lock"), json!(0)));
}

#[test]
fn doors_open_and_lock_by_the_clock() {
    let h = House::new(2);
    let all = h.times("all day", "00:00", "23:59");
    assert_eq!(why(h.rule(1, json!({ "open": all, "lock": all }))), "open-and-locked");
    assert_eq!(why(h.rule(1, json!({ "open": 99 }))), "missing");
    h.rule(1, json!({ "open": all })).unwrap();
    assert_eq!((h.door(1)["mode"].clone(), h.door(1)["held"].clone(), h.door(1)["rule"]["open"].clone()), (json!("open"), json!(1), json!(all)));
    assert_eq!(why(h.s.call("DELETE", &format!("schedules/{all}"), Value::Null)), "in-use");
    h.rule(1, json!({ "lock": all })).unwrap();
    assert_eq!((h.door(1)["mode"].clone(), h.door(1)["held"].clone(), h.tap(1, 1)), (json!("lock"), json!(0), 903));
    // Only once the first one is there.
    h.rule(1, json!({ "open": all, "first": true })).unwrap();
    assert_eq!(h.door(1)["mode"], "");
    assert_eq!(h.tap(1, 1), 0);
    assert_eq!((h.door(1)["mode"].clone(), h.door(2)["mode"].clone()), (json!("open"), json!("")));
    // Nothing asked for: nothing kept.
    h.rule(1, json!({})).unwrap();
    assert_eq!((h.door(1)["mode"].clone(), h.door(1)["held"].clone(), h.door(1)["rule"].clone()), (json!(""), json!(0), Value::Null));
    h.s.call("DELETE", &format!("schedules/{all}"), Value::Null).unwrap();
}

#[test]
fn doors_are_kept_open_by_hand() {
    let h = House::new(2);
    let all = h.times("all day", "00:00", "23:59");
    let hold = |b: Value| { let r = h.s.call("POST", "doors/hold", b); h.settled(); r };
    let now = |n: usize| (h.door(n)["mode"].as_str().unwrap().to_string(), h.door(n)["held"].as_i64().unwrap_or(0));
    let is = |m: &str, n: i64| (m.to_string(), n);
    // Against the clock, which has locked it; then the clock counts again.
    h.rule(1, json!({ "lock": all })).unwrap();
    assert_eq!(hold(json!({ "on": true, "doors": [h.doors[0]], "minutes": 5 })).unwrap(), json!({ "doors": 1, "away": [] }));
    assert_eq!((now(1), now(2)), (is("force", 1), is("", 0)));
    hold(json!({ "on": false, "doors": [h.doors[0]] })).unwrap();
    assert_eq!(now(1), is("lock", 0));
    // What was done last counts.
    h.s.post("lockdown", json!({ "on": true }));
    hold(json!({ "on": true })).unwrap();
    assert_eq!((now(1), now(2)), (is("force", 1), is("force", 1)));
    h.s.post("lockdown", json!({ "on": true }));
    h.settled();
    assert_eq!((now(2), h.door(2)["forced"].as_str()), (is("lock", 0), Some("")));
    h.s.post("lockdown", json!({ "on": false }));
    // For later: nothing happens yet. Times that are over or the wrong way round are refused.
    hold(json!({ "on": true, "doors": [h.doors[1]], "from": "2999-01-01T08:00", "until": "2999-01-01T10:00" })).unwrap();
    assert_eq!((now(2), h.door(2)["forced"].as_str()), (is("", 0), Some("2999-01-01 08:00:00|2999-01-01 10:00:00")));
    for (a, b) in [("2001-01-01 08:00", "2001-01-01 10:00"), ("2999-01-02 08:00", "2999-01-01 08:00"), ("soon", "later")] { assert_eq!(why(hold(json!({ "on": true, "doors": [h.doors[1]], "from": a, "until": b }))), "dates"); }
    hold(json!({ "on": false })).unwrap();
    assert_eq!(h.door(2)["forced"], "");
    // It ends by itself when its time is over.
    let soon = (chrono::Local::now() + chrono::Duration::seconds(3)).format("%Y-%m-%d %H:%M:%S").to_string();
    hold(json!({ "on": true, "doors": [h.doors[1]], "until": soon })).unwrap();
    assert_eq!(now(2), is("force", 1));
    until("the end", || now(2) == is("", 0) && h.door(2)["forced"] == "");
    // Never both doors of an airlock.
    h.zone("interlock", json!({ "doors": h.doors }));
    assert_eq!(why(hold(json!({ "on": true }))), "interlock");
}

#[test]
fn two_ways_and_two_people() {
    let h = House::new(2);
    h.rule(1, json!({ "ways": ["card", "face", "nonsense"] })).unwrap();
    assert_eq!(h.door(1)["rule"]["ways"], json!(["face", "card"]));
    assert_eq!([h.by(1, 1, "face"), h.by(1, 1, "face"), h.by(2, 1, "card"), h.by(1, 1, "card"), h.by(1, 1, "card")], [941, 941, 941, 0, 941]);
    assert_eq!(h.by(1, 2, "face"), 0);
    let bosses = h.s.post("groups", json!({ "name": "bosses", "doors": [] }))["id"].clone();
    h.s.call("PUT", &format!("people/{}", h.people[2]), json!({ "pin": "3", "name": "P3", "card": "7003", "active": true, "groups": [h.group, bosses] })).unwrap();
    h.rule(2, json!({ "two": true, "second": bosses })).unwrap();
    // Not the same one twice, and one of them a boss.
    assert_eq!([h.tap(1, 2), h.tap(1, 2), h.tap(2, 2), h.tap(3, 2)], [940, 940, 940, 0]);
    let e = h.s.get("events?class=granted");
    let both: Vec<&str> = e["rows"].as_array().unwrap().iter().take(2).map(|e| e["name"].as_str().unwrap()).collect();
    assert!(both.contains(&"P3") && both.contains(&"P2"), "{both:?}");
}

#[test]
fn a_guard_watches_while_nobody_is_there() {
    let h = House::new(2);
    let keys = h.s.post("groups", json!({ "name": "keys", "doors": [] }))["id"].clone();
    h.s.call("PUT", &format!("people/{}", h.people[0]), json!({ "pin": "1", "name": "P1", "card": "7001", "active": true, "groups": [h.group, keys] })).unwrap();
    assert_eq!(why(h.s.call("POST", "zones", json!({ "name": "g", "kind": "guard", "config": {} }))), "guard-doors");
    let z = h.zone("guard", json!({ "doors": [h.doors[0]], "keys": [keys], "delay": 0, "inputs": [{ "sn": h.sn, "number": 5 }] }));
    let set = |on: bool| h.s.post(&format!("zones/{z}/guard"), json!({ "on": on }));
    // Off: a normal door, and a detector says nothing.
    assert_eq!(h.tap(2, 1), 0);
    h.happen("input", 5);
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(h.see(z)["state"], "");
    h.shut();
    set(true);
    assert_eq!((h.tap(2, 1), h.tap(2, 2), h.see(z)["state"].clone()), (905, 0, json!("armed")));
    h.happen("forced", 1);
    until("the intrusion", || h.see(z)["state"] == "alarm");
    assert_eq!(h.s.get("live")["guards"][0]["state"], "alarm");
    let e = h.s.get("events?class=alarm");
    assert!(e["rows"].as_array().unwrap().iter().any(|e| e["event"] == 914 && e["door"] == h.door(1)["name"]), "{e}");
    // Who has the key ends it by entering.
    assert_eq!((h.tap(1, 1), h.see(z)["state"].clone(), h.tap(2, 1)), (0, json!(""), 0));
    // The detector, and only once.
    set(true);
    h.happen("input", 5);
    until("the detector", || h.see(z)["state"] == "alarm");
    h.happen("input", 5);
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(h.codes().iter().filter(|c| **c == 914).count(), 2);
    set(false);
    // Time to leave: nothing is refused yet.
    h.s.call("PUT", &format!("zones/{z}"), json!({ "name": "g", "kind": "guard", "config": { "doors": [h.doors[0]], "keys": [], "delay": 3600 } })).unwrap();
    set(true);
    assert_eq!(h.tap(2, 1), 0);
}

#[test]
fn a_lost_card_opens_nothing_and_is_reported() {
    let h = House::new(1);
    let show = |card: &str| h.s.post("tap", json!({ "sn": h.sn, "card": card, "door": 1 }))["event"].as_i64().unwrap();
    assert_eq!(show("7001"), 0);
    assert_eq!(why(h.s.call("POST", "blocked", json!({ "card": "12x" }))), "card");
    h.s.post("blocked", json!({ "card": "7001", "reason": "lost" }));
    h.settled();
    assert_eq!(h.s.get("blocked")[0]["name"], "P1");
    assert_ne!(show("7001"), 0);
    until("the report", || h.codes().contains(&913));
    // The person still comes in otherwise, and nobody gets that card.
    assert_eq!(h.by(1, 1, "face"), 0);
    let p = |card: &str| json!({ "pin": "2", "name": "P2", "card": card, "active": true, "groups": [h.group] });
    assert_eq!(why(h.s.call("PUT", &format!("people/{}", h.people[1]), p("7001"))), "card-blocked");
    h.s.call("DELETE", "blocked/7001", Value::Null).unwrap();
    h.s.call("PUT", &format!("people/{}", h.people[1]), p("7001")).unwrap();
    h.settled();
    assert_eq!(show("7001"), 0);
}

#[test]
fn a_pass_opens_as_its_owner_may() {
    let h = House::new(2);
    let show = |text: &str, door: i64| h.s.post("tap", json!({ "sn": h.sn, "qr": text, "door": door }))["event"].as_i64().unwrap();
    let pass = h.s.post(&format!("people/{}/pass", h.people[0]), json!({ "minutes": 5 }));
    let text = pass["text"].as_str().unwrap();
    assert!(pass["svg"].as_str().unwrap().starts_with("<svg"));
    assert_eq!((show(text, 1), h.last()["name"].clone(), h.last()["method"].clone()), (0, json!("P1"), json!("qr")));
    assert_eq!((show(&text.replace(".1.", ".2."), 1), show("https://example.com", 1)), (904, 904));
    // Rights count as with a card, and so do the rules of the door.
    let one = h.s.post("groups", json!({ "name": "one", "doors": [{ "door": h.doors[0], "schedule": 1 }] }))["id"].clone();
    h.s.call("PUT", &format!("people/{}", h.people[0]), json!({ "pin": "1", "name": "P1", "card": "", "active": true, "groups": [one] })).unwrap();
    assert_eq!(show(text, 2), 23);
    h.s.post("lockdown", json!({ "on": true }));
    assert_eq!(show(text, 1), 903);
    h.s.post("lockdown", json!({ "on": false }));
    // An expected visitor walks in without the desk; not before the time.
    let at = |m: i64| (chrono::Local::now() + chrono::Duration::minutes(m)).format("%Y-%m-%dT%H:%M").to_string();
    let visit = |from: i64| h.s.post("visitors", json!({ "name": "Vee", "company": "", "phone": "", "purpose": "", "card": "", "host": h.people[1], "grp": h.group, "starts": at(from), "ends": at(from + 60) }))["id"].as_i64().unwrap();
    let (now, later) = (visit(-5), visit(120));
    let text = |id: i64| h.s.post(&format!("visitors/{id}/pass"), json!({}))["text"].as_str().unwrap().to_string();
    assert_eq!((show(&text(now), 1), show(&text(later), 1)), (0, 29));
    let state = |id: i64| h.s.get("visitors").as_array().unwrap().iter().find(|v| v["id"] == id).unwrap()["state"].clone();
    assert_eq!((state(now), state(later)), (json!("in"), json!("expected")));
    let t = text(now);
    h.s.post(&format!("visitors/{now}/leave"), json!({}));
    assert_eq!(show(&t, 1), 904);
    assert_eq!(why(h.s.call("POST", &format!("visitors/{now}/pass"), json!({}))), "visitor-over");
}

#[test]
fn plans_keep_places_and_a_picture() {
    let s = Site::new();
    assert_eq!(why(s.call("POST", "plans", json!({ "name": " " }))), "name-missing");
    assert_eq!(why(s.call("POST", "plans", json!({ "name": "x", "picture": "aGVsbG8=" }))), "photo");
    let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    let id = s.post("plans", json!({ "name": "1F", "picture": png, "spots": [{ "kind": "door", "id": 7, "x": -5, "y": 2000 }, { "kind": "cat", "id": 1 }, { "kind": "item", "model": "sofa", "x": 10, "y": 20, "turn": -90, "size": 9000 }] }))["id"].clone();
    let p = s.get("plans")[0].clone();
    assert_eq!((p["spots"].clone(), p["picture"].clone(), s.get(&format!("plans/{id}/picture"))), (json!([{ "kind": "door", "id": 7, "x": 0, "y": 1000 }, { "kind": "item", "id": 0, "model": "sofa", "x": 10, "y": 20, "turn": 270, "size": 400 }]), json!(1), json!(png)));
    s.call("PUT", &format!("plans/{id}"), json!({ "name": "2F", "spots": [] })).unwrap();
    assert_eq!((s.get("plans")[0]["name"].clone(), s.get("plans")[0]["picture"].clone()), (json!("2F"), json!(1)));
    s.call("PUT", &format!("plans/{id}"), json!({ "name": "2F", "spots": [], "picture": "" })).unwrap();
    assert_eq!(s.get("plans")[0]["picture"], 0);
    s.call("DELETE", &format!("plans/{id}"), Value::Null).unwrap();
    assert_eq!(s.get("plans"), json!([]));
}

/// A mail server that takes everything; the mails as they came.
fn mail_server() -> (u16, Arc<Mutex<Vec<String>>>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let (port, got) = (l.local_addr().unwrap().port(), Arc::new(Mutex::new(vec![])));
    let mails = got.clone();
    std::thread::spawn(move || for c in l.incoming().flatten() {
        let (mut w, mut r) = (c.try_clone().unwrap(), BufReader::new(c));
        let _ = w.write_all(b"220 test\r\n");
        let (mut line, mut mail) = (String::new(), String::new());
        while { line.clear(); r.read_line(&mut line).is_ok_and(|n| n > 0) } {
            mail.push_str(&line);
            let answer = match line.get(..4).unwrap_or("") {
                "DATA" => {
                    let _ = w.write_all(b"354 go\r\n");
                    while { line.clear(); r.read_line(&mut line).is_ok_and(|n| n > 0) && line != ".\r\n" } { mail.push_str(&line) }
                    mails.lock().unwrap().push(std::mem::take(&mut mail));
                    "250 ok"
                }
                "QUIT" => "221 bye",
                _ => "250 ok",
            };
            let _ = w.write_all(format!("{answer}\r\n").as_bytes());
        }
    });
    (port, got)
}

#[test]
fn rules_mail_call_and_lock() {
    let h = House::new(2);
    let bad = |c: Value| why(h.s.call("POST", "rules", json!({ "name": "r", "config": c })));
    let to = |k: &str, to: &str| json!({ "classes": ["denied"], "does": [{ "kind": k, "to": to }] });
    assert_eq!([bad(json!({ "does": [] })), bad(json!({ "events": [23] })), bad(to("mail", "nobody")), bad(to("hook", "file:///x")), bad(to("arm", ""))], ["rule-when", "rule-does", "mail-address", "bad-address", "rule-zone"].map(String::from));
    assert_eq!(why(h.s.call("POST", "mail/test", json!({ "to": "a@example.com" }))), "no-mail-server");
    let (port, mails) = mail_server();
    h.s.call("PUT", "mail", json!({ "host": "127.0.0.1", "port": port, "how": "none", "user": "", "password": "", "from": "door@example.com" })).unwrap();
    h.s.post("mail/test", json!({ "to": "a@example.com" }));
    assert!(mails.lock().unwrap()[0].contains("RCPT TO:<a@example.com>"));
    let (web, calls) = other_system(|r| Response::new(if r.path == "down" { 500 } else { 200 }, "application/json", "{}"));
    let hook = |p: &str| format!("http://127.0.0.1:{}{p}", web.port);
    // Before there is a rule nothing counts.
    assert_eq!(h.tap(9, 1), 27);
    h.s.post("rules", json!({ "name": "Strangers", "active": true, "config": { "events": [27], "doors": [h.doors[0]], "pause": 60, "names": { "27": "Unknown" }, "does": [{ "kind": "mail", "to": "a@example.com, b@example.com" }, { "kind": "hook", "to": hook("/in") }, { "kind": "hook", "to": hook("/down") }, { "kind": "lock", "door": h.doors[1] }] } }));
    // Another door does not count, and the pause makes one out of two.
    assert_eq!([h.tap(9, 2), h.tap(9, 1), h.tap(9, 1)], [27; 3]);
    until("the mail", || mails.lock().unwrap().len() == 2);
    let m = mails.lock().unwrap()[1].clone();
    assert!(m.contains("RCPT TO:<b@example.com>") && m.contains("Unknown") && m.contains("[MyOfficeStation] Strangers"), "{m}");
    until("the call", || calls.lock().unwrap().iter().any(|c| c.0 == "POST in"));
    let c = calls.lock().unwrap().iter().filter(|c| c.0 == "POST in").cloned().collect::<Vec<_>>();
    assert!(c.len() == 1 && c[0].2.contains("\"event\":27") && c[0].2.contains("Unknown"), "{c:?}");
    until("the lock", || h.door(2)["mode"] == "lock");
    // What did not get through is kept and told.
    until("the trouble", || h.s.get("outbox").as_array().unwrap().iter().any(|o| o["target"] == hook("/down") && o["problem"] == "HTTP 500" && o["state"] == "waiting"));
    let r = h.s.get("rules")[0].clone();
    h.s.call("DELETE", &format!("rules/{}", r["id"]), Value::Null).unwrap();
}

/// Just enough of LDAP: a sign-in and one search.
fn directory_server(people: Arc<Mutex<Vec<[&'static str; 4]>>>) -> u16 {
    fn tlv(tag: u8, b: &[u8]) -> Vec<u8> { let mut v = vec![tag]; if b.len() < 128 { v.push(b.len() as u8) } else { v.push(0x82); v.extend((b.len() as u16).to_be_bytes()) } v.extend(b); v }
    let text = |s: &str| tlv(4, s.as_bytes());
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    std::thread::spawn(move || for mut c in l.incoming().flatten() {
        loop {
            let mut h = [0u8; 2];
            if c.read_exact(&mut h).is_err() { break }
            let mut n = h[1] as usize;
            if n > 128 { let mut m = vec![0u8; n - 128]; c.read_exact(&mut m).unwrap(); n = m.iter().fold(0, |a, b| a << 8 | *b as usize) }
            let mut b = vec![0u8; n];
            c.read_exact(&mut b).unwrap();
            // The number of the message, then what is asked.
            let (id, rest) = b.split_at(2 + b[1] as usize);
            let send = |parts: &[Vec<u8>]| tlv(0x30, &[id.to_vec(), parts.concat()].concat());
            let result = |tag: u8, code: u8| tlv(tag, &[vec![10, 1, code], text(""), text("")].concat());
            let out = match rest[0] {
                0x60 => send(&[result(0x61, if rest.windows(6).any(|w| w == b"secret") { 0 } else { 49 })]),
                0x63 => {
                    let mut all = vec![];
                    for [pin, name, dep, card] in people.lock().unwrap().iter() {
                        let one = |k: &str, v: &str| tlv(0x30, &[text(k), tlv(0x31, &text(v))].concat());
                        all.extend(send(&[tlv(0x64, &[text("CN=x"), tlv(0x30, &[one("employeeNumber", pin), one("displayName", name), one("department", dep), one("card", card)].concat())].concat())]));
                    }
                    let page = tlv(0x30, &[vec![2, 1, 0], text("")].concat());
                    all.extend(send(&[result(0x65, 0), tlv(0xa0, &tlv(0x30, &[text("1.2.840.113556.1.4.319"), tlv(4, &page)].concat()))]));
                    all
                }
                _ => break,
            };
            c.write_all(&out).unwrap();
        }
    });
    port
}

#[test]
fn people_come_from_the_directory() {
    let h = House::new(1);
    let list = Arc::new(Mutex::new(vec![["2001", "Ann", "Sales", "880001"], ["2002", "Bob", "Sales", "7001"], ["x", "No number", "", ""], ["2", "P2 renamed", "Lab", ""]]));
    let port = directory_server(list.clone());
    let set = |more: Value| { let mut b = json!({ "url": format!("ldap://127.0.0.1:{port}"), "user": "cn=reader", "password": "secret", "base": "dc=x", "filter": "(objectClass=person)", "pin": "employeeNumber", "name": "displayName", "department": "department", "card": "card", "group": h.group, "off": true, "hours": 0 }); for (k, v) in more.as_object().unwrap() { b[k] = v.clone() } h.s.call("PUT", "directory", b) };
    assert_eq!((why(h.s.call("POST", "directory/test", json!({}))), why(set(json!({ "url": "http://x" }))), why(set(json!({ "pin": "a)(b" })))), ("no-directory".into(), "ldap-address".into(), "ldap-fields".into()));
    set(json!({ "password": "wrong" })).unwrap();
    assert!(h.s.call("POST", "directory/test", json!({})).is_err());
    set(json!({})).unwrap();
    let r = h.s.post("directory/test", json!({}));
    assert_eq!((r["found"].clone(), r["left"].clone(), r["first"][0]["name"].clone(), h.s.get("people").as_array().unwrap().len()), (json!(3), json!(1), json!("Ann"), 3));
    let r = h.s.post("directory/sync", json!({}));
    assert_eq!((r["added"].clone(), r["changed"].clone(), r["cards"].clone()), (json!(2), json!(1), json!(["2002"])));
    let of = |pin: &str| h.s.get("people").as_array().unwrap().iter().find(|p| p["pin"] == pin).unwrap().clone();
    assert_eq!((of("2")["name"].clone(), of("2")["card"].clone(), of("2001")["groups"].clone(), of("2002")["card"].clone()), (json!("P2 renamed"), json!("7002"), json!([h.group]), json!("")));
    h.settled();
    assert_eq!(h.tap(2001, 1), 0);
    // Gone there, stopped here; back there, back here. Whom nobody brought in stays.
    list.lock().unwrap().remove(0);
    assert_eq!(h.s.post("directory/sync", json!({}))["stopped"], 1);
    assert_eq!((of("2001")["active"].clone(), of("1")["active"].clone()), (json!(0), json!(1)));
    list.lock().unwrap().push(["2001", "Ann", "Sales", "880001"]);
    h.s.post("directory/sync", json!({}));
    assert_eq!(of("2001")["active"], 1);
    // An empty answer changes nothing.
    list.lock().unwrap().clear();
    assert_eq!(why(h.s.call("POST", "directory/sync", json!({}))), "ldap-nobody");
    assert_eq!(h.s.get("directory")["last"]["problem"], "ldap-nobody");
    assert_eq!(h.s.get("directory").get("password"), None);
}

#[test]
fn an_account_has_the_rights_it_was_given() {
    let h = House::new(1);
    h.s.post("operators", json!({ "name": "desk", "password": "desk desk", "role": "custom", "rights": { "visitors": 2, "events": 1, "doors": 1, "settings": 2, "operators": 2 } }));
    let q = HashMap::new();
    let me = h.s.s.api("POST", "login", &q, &json!({ "name": "desk", "password": "desk desk" }), "").unwrap();
    assert_eq!((me["role"].clone(), me["rights"]["visitors"].clone(), me["rights"]["people"].clone(), me["rights"].get("settings")), (json!("custom"), json!(2), json!(0), None));
    let t = me["token"].as_str().unwrap();
    let may = |m: &str, p: &str| h.s.s.api(m, p, &q, &json!({}), t).map_or_else(|e| e.0 != 403, |_| true);
    for (m, p) in [("GET", "live"), ("GET", "visitors"), ("POST", "visitors"), ("GET", "events"), ("GET", "doors"), ("GET", "settings"), ("GET", "me")] { assert!(may(m, p), "{m} {p}") }
    let door = format!("doors/{}/open", h.doors[0]);
    let photo = format!("people/{}/photo", h.people[0]);
    for (m, p) in [("GET", "people"), ("GET", photo.as_str()), ("POST", "people"), ("POST", door.as_str()), ("POST", "lockdown"), ("POST", "tap"), ("GET", "operators"), ("POST", "operators"), ("GET", "audit"), ("PUT", "settings"), ("GET", "rules"), ("GET", "mail"), ("GET", "directory"), ("GET", "database"), ("POST", "assistant"), ("GET", "recordings"), ("GET", "blocked"), ("POST", "zones"), ("GET", "attendance/report"), ("GET", "plans")] { assert!(!may(m, p), "{m} {p}") }
}
