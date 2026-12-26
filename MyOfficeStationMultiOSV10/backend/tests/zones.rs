//! What reaches across doors, visitors, working time, recording, encryption and the other system's
//! events: each with virtual terminals, cameras and servers, over real connections.
use net::http::Response;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
mod site;
use site::{until, Site};

/// A terminal with some doors, a group for all of them, and people 1, 2, 3 in it.
struct House { s: Site, sn: String, doors: Vec<i64>, group: i64, people: Vec<i64> }
impl House {
    fn new(n: usize) -> House { House::with(n, false) }
    fn with(n: usize, osdp: bool) -> House {
        let s = Site::new();
        let sn = s.post("devices/virtual", json!({ "name": "V", "doors": n, "osdp": osdp }))["sn"].as_str().unwrap().to_string();
        let doors: Vec<i64> = s.get("doors").as_array().unwrap().iter().map(|d| d["id"].as_i64().unwrap()).collect();
        let group = s.post("groups", json!({ "name": "G", "doors": doors.iter().map(|d| json!({ "door": d, "schedule": 1 })).collect::<Vec<_>>() }))["id"].as_i64().unwrap();
        let people = (1..=3).map(|i| s.post("people", json!({ "pin": i.to_string(), "name": format!("P{i}"), "card": (7_000 + i).to_string(), "groups": [group] }))["id"].as_i64().unwrap()).collect();
        let h = House { s, sn, doors, group, people };
        h.settled();
        h
    }
    fn settled(&self) { until("the terminal", || self.s.get("devices").as_array().unwrap().iter().all(|d| d["waiting"] == 0 && d["online"] == true)) }
    fn tap(&self, pin: i64, door: usize) -> i64 { self.at(pin, door, 0) }
    fn at(&self, pin: i64, door: usize, floor: i64) -> i64 { self.s.post("tap", json!({ "sn": self.sn, "pin": pin.to_string(), "door": door, "floor": floor }))["event"].as_i64().unwrap() }
    fn zone(&self, kind: &str, config: Value) -> i64 { let id = self.s.post("zones", json!({ "name": kind, "kind": kind, "config": config }))["id"].as_i64().unwrap(); self.settled(); id }
    fn see(&self, id: i64) -> Value { self.s.get("zones").as_array().unwrap().iter().find(|z| z["id"] == id).unwrap().clone() }
    fn happen(&self, what: &str, door: usize) { self.s.post(&format!("devices/{}/happen", self.sn), json!({ "what": what, "door": door })); }
    fn last(&self) -> Value { self.s.get("events")["rows"][0].clone() }
    /// Doors fall shut after three seconds.
    fn shut(&self) { until("the doors to close", || self.s.get("doors").as_array().unwrap().iter().all(|d| d["sensor"] == 1)) }
}
fn why(r: Result<Value, station::Fail>) -> String { r.unwrap_err().1 }

#[test]
fn nobody_enters_twice() {
    let h = House::new(2);
    let bad = |c: Value| why(h.s.call("POST", "zones", json!({ "name": "A", "kind": "area", "config": c })));
    assert_eq!((bad(json!({ "in": [] })), bad(json!({ "in": [h.doors[0]], "rule": "hard" }))), ("zone-doors".into(), "zone-exit".into()));
    let z = h.zone("area", json!({ "in": [h.doors[0]], "out": [h.doors[1]], "rule": "hard", "most": 2 }));
    // In, not in again, out, not out again, in again.
    assert_eq!([h.tap(1, 1), h.tap(1, 1), h.tap(1, 2), h.tap(1, 2), h.tap(1, 1)], [0, 24, 0, 24, 0]);
    assert_eq!((h.last()["class"].as_str(), h.see(z)["people"][0]["name"].as_str()), (Some("granted"), Some("P1")));
    // Two at most.
    assert_eq!((h.tap(2, 1), h.tap(3, 1)), (0, 900));
    assert_eq!(h.tap(2, 2), 0);
    assert_eq!(h.tap(3, 1), 0);
    // An operator lets the area forget somebody.
    assert_eq!(h.tap(1, 1), 24);
    h.s.post(&format!("zones/{z}/forgive"), json!({ "pin": "1" }));
    assert_eq!(h.tap(1, 1), 0);
    // Only told, not stopped.
    h.s.call("PUT", &format!("zones/{z}"), json!({ "name": "A", "kind": "area", "config": { "in": [h.doors[0]], "out": [h.doors[1]], "rule": "soft" } })).unwrap();
    assert_eq!(h.tap(1, 1), 0);
    let e = h.s.get("events?class=alarm");
    assert_eq!((e["rows"][0]["event"].clone(), e["rows"][0]["name"].clone(), e["total"].clone()), (json!(911), json!("P1"), json!(1)));
    h.s.call("DELETE", &format!("zones/{z}"), Value::Null).unwrap();
    h.settled();
    assert_eq!([h.tap(1, 1), h.tap(1, 1)], [0, 0]);
}

#[test]
fn only_one_door_of_an_airlock_opens() {
    let h = House::new(3);
    h.zone("interlock", json!({ "doors": [h.doors[0], h.doors[1]] }));
    assert_eq!((h.tap(1, 1), h.tap(2, 2), h.tap(2, 3)), (0, 25, 0));
    assert_eq!(why(h.s.call("POST", &format!("doors/{}/open", h.doors[1]), Value::Null)), "interlock");
    h.shut();
    assert_eq!((h.tap(2, 2), h.tap(1, 1)), (0, 25));
    // Forced open counts as open, until somebody closes it.
    h.shut();
    h.happen("forced", 1);
    until("the alarm", || h.s.get("doors")[0]["alarm"] == 2);
    std::thread::sleep(Duration::from_millis(3500));
    assert_eq!(h.tap(2, 2), 25);
    h.happen("closed", 1);
    h.shut();
    assert_eq!(h.tap(2, 2), 0);
}

#[test]
fn a_fire_opens_doors_and_counts_people() {
    let h = House::new(4);
    let area = h.zone("area", json!({ "in": [h.doors[0]], "out": [h.doors[1]], "rule": "hard" }));
    let z = h.zone("fire", json!({ "doors": [h.doors[0], h.doors[1]], "points": [h.doors[3]], "areas": [area], "inputs": [{ "sn": h.sn, "number": 3 }] }));
    assert_eq!((h.tap(1, 1), h.tap(2, 1)), (0, 0));
    // The fire panel's contact.
    h.happen("input", 3);
    until("the fire", || h.see(z)["state"] == "fire");
    until("the doors to stay open", || { let d = h.s.get("doors"); d[0]["sensor"] == 2 && d[1]["sensor"] == 2 && d[0]["held"] == 1 && d[2]["held"] != 1 });
    std::thread::sleep(Duration::from_millis(3600));
    assert_eq!(h.s.get("doors")[0]["sensor"], 2, "it does not fall shut");
    assert_eq!((h.see(z)["people"].as_array().unwrap().len(), h.s.get("live")["fires"][0]["state"].clone()), (2, json!("fire")));
    // Nobody is held back now, and who is seen at the assembly point is safe.
    assert_eq!((h.tap(1, 1), h.tap(1, 4)), (0, 0));
    let of = |pin: &str| h.see(z)["people"].as_array().unwrap().iter().find(|p| p["pin"] == pin).unwrap().clone();
    assert!(of("1")["safe"] != "" && of("2")["safe"] == "");
    h.s.call("PUT", &format!("muster/{}", of("2")["id"]), json!({ "safe": true })).unwrap();
    assert_eq!(of("2")["marked"], "admin");
    // Not changed while it burns.
    assert_eq!(why(h.s.call("DELETE", &format!("zones/{z}"), Value::Null)), "in-use");
    h.s.post(&format!("zones/{z}/alarm"), json!({ "on": false }));
    h.shut();
    assert_eq!(h.s.get("doors")[0]["held"], 0);
    // A drill opens nothing.
    assert_eq!(h.s.post(&format!("zones/{z}/alarm"), json!({ "on": true, "drill": true }))["away"], json!([]));
    assert_eq!((h.see(z)["state"].clone(), h.s.get("doors")[0]["held"].clone(), h.last()["event"].clone()), (json!("drill"), json!(0), json!(921)));
    h.s.post(&format!("zones/{z}/alarm"), json!({ "on": false }));
    assert_eq!(h.last()["event"], 922);
}

#[test]
fn a_lift_takes_people_to_their_floors() {
    let h = House::new(1);
    assert_eq!(h.at(1, 1, 2), 23, "no lift there");
    let z = h.zone("lift", json!({ "door": h.doors[0], "floors": [{ "name": "B1" }, { "name": "Lobby" }, { "name": "Office" }] }));
    let never = h.s.post("schedules", json!({ "name": "never", "days": [[], [], [], [], [], [], []] }))["id"].clone();
    h.s.call("PUT", &format!("groups/{}", h.group), json!({ "name": "G", "doors": [{ "door": h.doors[0], "schedule": 1 }], "floors": [{ "lift": z, "floor": 2, "schedule": 1 }, { "lift": z, "floor": 3, "schedule": never }] })).unwrap();
    h.settled();
    assert_eq!([h.at(1, 1, 1), h.at(1, 1, 3), h.at(1, 1, 2)], [23, 22, 0]);
    assert_eq!((h.last()["note"].as_str(), h.s.get("groups")[0]["floors"].as_array().unwrap().len()), (Some("Lobby"), 2));
}

#[test]
fn visitors_come_and_go() {
    let h = House::new(2);
    let t = |m: i64| (chrono::Local::now() + chrono::Duration::minutes(m)).format("%Y-%m-%dT%H:%M").to_string();
    let v = |from: i64, to: i64| json!({ "name": "Guest", "company": "ACME", "phone": "010-1234", "host": h.people[0], "purpose": "Talk", "starts": t(from), "ends": t(to), "grp": h.group, "card": "9001" });
    let id = h.s.post("visitors", v(-10, 60))["id"].clone();
    assert!(!h.s.get("visitors").to_string().contains("010-1234"));
    assert_eq!(h.s.get(&format!("visitors/{id}/phone")), "010-1234");
    assert_eq!(why(h.s.call("POST", "visitors", v(60, -10))), "dates");
    h.s.post(&format!("visitors/{id}/arrive"), Value::Null);
    h.settled();
    let one = h.s.get("visitors")[0].clone();
    let pin: i64 = one["pin"].as_str().unwrap().parse().unwrap();
    assert_eq!((one["state"].as_str(), one["host_name"].as_str(), h.tap(pin, 1)), (Some("in"), Some("P1"), 0));
    assert_eq!((h.last()["name"].as_str(), h.s.get("people").as_array().unwrap().len(), h.s.get("live")["visitors"].clone()), (Some("Guest"), 3, json!(1)));
    assert_eq!(why(h.s.call("DELETE", &format!("visitors/{id}"), Value::Null)), "in-use");
    h.s.post(&format!("visitors/{id}/leave"), Value::Null);
    h.settled();
    assert_eq!((h.tap(pin, 1), h.s.get("visitors")[0]["state"].as_str()), (27, Some("out")));
    // Too late to arrive; one that is called off.
    let id = h.s.post("visitors", v(-60, -10))["id"].clone();
    assert_eq!(why(h.s.call("POST", &format!("visitors/{id}/arrive"), Value::Null)), "visitor-late");
    h.s.post(&format!("visitors/{id}/cancel"), Value::Null);
    assert_eq!(why(h.s.call("POST", &format!("visitors/{id}/arrive"), Value::Null)), "visitor-over");
}

#[test]
fn working_time_is_added_up() {
    let h = House::new(1);
    let every = json!(["09:00", "18:00"]);
    let shift = h.s.post("shifts", json!({ "name": "Office", "config": { "days": [every, every, every, every, every, every, every], "breaks": [["12:00", "13:00"]], "late": 5, "early": 5, "overtime": 30 } }))["id"].clone();
    assert_eq!(h.s.get("shifts")["usual"], shift);
    let day = |back: i64| (chrono::Local::now() - chrono::Duration::days(back)).format("%Y-%m-%d").to_string();
    let stamp = |pin: &str, at: String, why: &str| h.s.call("POST", "stamps", json!({ "pin": pin, "at": at, "reason": why }));
    assert_eq!(why(stamp("1", format!("{} 09:10", day(3)), "")), "reason");
    for (pin, at) in [("1", format!("{} 09:10", day(3))), ("1", format!("{}T20:00", day(3))), ("2", format!("{} 08:50", day(2)))] { stamp(pin, at, "forgot the card").unwrap(); }
    h.s.post("leaves", json!({ "pin": "1", "starts": day(2), "ends": day(2), "kind": "annual" }));
    h.s.call("PUT", "holidays", json!({ "holidays": [{ "day": day(1), "name": "Feast" }] })).unwrap();
    // Registered today: person 3 was not absent before. Person 2 began earlier.
    h.s.call("PUT", &format!("people/{}", h.people[1]), json!({ "pin": "2", "name": "P2", "card": "7002", "groups": [h.group], "starts": day(9) })).unwrap();
    let r = h.s.get(&format!("attendance/report?from={}&to={}", day(3), day(1)));
    assert!(!r["days"].as_array().unwrap().iter().any(|d| d["pin"] == "3"));
    let of = |pin: &str, back: i64| r["days"].as_array().unwrap().iter().find(|d| d["pin"] == pin && d["day"] == day(back)).unwrap().clone();
    let d = of("1", 3);
    assert_eq!((d["state"].as_str(), d["late"].as_i64(), d["overtime"].as_i64(), d["worked"].as_i64(), d["hand"].as_bool()), (Some("late"), Some(10), Some(120), Some(590), Some(true)));
    assert_eq!([&of("1", 2)["state"], &of("2", 2)["state"], &of("2", 3)["state"], &of("2", 1)["state"]], ["leave", "incomplete", "absent", "holiday"]);
    let sum = r["people"].as_array().unwrap().iter().find(|p| p["pin"] == "1").unwrap().clone();
    assert_eq!((sum["worked"].as_i64(), sum["leaveDays"].as_i64(), sum["absentDays"].as_i64(), sum["shift"].as_str()), (Some(590), Some(1), Some(0), Some("Office")));
    assert!(h.s.get("audit").to_string().contains("stamp-added"));
    assert_eq!(why(h.s.call("GET", "attendance/report?from=2020-01-01&to=2026-01-01", Value::Null)), "span");
}

#[test]
fn cards_travel_through_osdp_readers() {
    let h = House::with(2, true);
    until("the secure channel", || h.s.get(&format!("devices/{}/readers", h.sn)).as_array().unwrap().iter().all(|r| r["secure"] == true));
    assert_eq!((h.tap(1, 2), h.last()["method"].as_str(), h.last()["name"].as_str()), (0, Some("card"), Some("P1")));
    until("the lock", || h.s.get(&format!("devices/{}/readers", h.sn))[1]["relay"] == true);
    h.s.call("PUT", &format!("people/{}", h.people[1]), json!({ "pin": "2", "name": "P2", "groups": [h.group] })).unwrap();
    assert_eq!(why(h.s.call("POST", "tap", json!({ "sn": h.sn, "pin": "2", "door": 1 }))), "no-card");
}

#[test]
fn a_camera_is_recorded_around_an_event() {
    let service = camera::Service::start(camera::Camera::new("Door cam", "admin", "secret", "test", camera::source::SIZE), "127.0.0.1", 0, 0, false).unwrap();
    let h = House::new(1);
    let cam = h.s.post("cameras", json!({ "name": "C", "address": format!("http://127.0.0.1:{}/onvif/device_service", service.http), "login": "admin", "password": "secret" }))["id"].clone();
    h.s.call("PUT", &format!("doors/{}", h.doors[0]), json!({ "name": "Main", "seconds": 5, "camera": cam })).unwrap();
    h.s.call("PUT", &format!("cameras/{cam}/record"), json!({ "record": "event" })).unwrap();
    // Some seconds to look back on.
    std::thread::sleep(Duration::from_secs(5));
    assert_eq!(h.s.get("recordings")["rows"], json!([]));
    h.tap(1, 1);
    // Somebody right behind: the same recording shows both.
    h.tap(2, 1);
    let event = h.last()["id"].clone();
    until("the recording", || h.s.get("recordings")["rows"].as_array().unwrap().len() == 1);
    let r = h.s.get(&format!("recordings?event={event}"))["rows"][0].clone();
    let frames = r["frames"].as_i64().unwrap();
    assert!(frames > 20 && r["name"] == "C" && r["reason"] == "event", "{r}");
    let f = h.s.get(&format!("recordings/{}/frames?from=2&most=5", r["id"]));
    assert!(f["total"] == frames && f["frames"].as_array().unwrap().len() == 5 && f["frames"][0]["picture"].as_str().unwrap().starts_with("/9j/"));
    // Seconds before the event are there; on the disk no picture is readable.
    assert!(r["starts"].as_str().unwrap() < h.s.get(&format!("events?class=granted"))["rows"][0]["at"].as_str().unwrap());
    let file = std::fs::read_dir(h.s._d.path().join("recordings")).unwrap().next().unwrap().unwrap().path();
    assert!(!std::fs::read(&file).unwrap().windows(3).any(|w| w == [0xff, 0xd8, 0xff]) || std::fs::read(&file).unwrap().windows(4).all(|w| w != b"JFIF"));
    let a = h.s.get(&format!("recordings/{}/avi", r["id"]));
    assert!(a["piece"].as_str().unwrap().starts_with("UklGR") && a["size"].as_i64().unwrap() > 10_000);
    h.s.call("DELETE", &format!("recordings/{}", r["id"]), Value::Null).unwrap();
    assert!(!file.exists());
}

#[test]
fn terminals_and_api_encrypted() {
    let h = House::new(1);
    let v = h.s.call("PUT", "certificate", json!({ "on": true, "only": true })).unwrap();
    assert!(v["fingerprint"].as_str().unwrap().len() == 95 && !v.to_string().contains("PRIVATE"));
    std::thread::sleep(Duration::from_millis(1500));
    until("the terminal by https", || h.tap(1, 1) == 0 && h.s.get("events")["total"].as_i64().unwrap() > 0);
    // No longer unencrypted.
    assert_eq!(h.s.terminal("POST", &format!("cdata?SN={}&table=rtlog", h.sn), "x").0, 403);
    let api = station::serve(h.s.s.clone(), "127.0.0.1", 0).unwrap();
    let ask = |scheme: &str, t: net::client::Trust| net::client::ask_trusting("GET", &format!("{scheme}://127.0.0.1:{}/api/state", api.port), &[], &[], Duration::from_secs(5), &t);
    let pem = v["certificate"].as_str().unwrap().to_string();
    assert_eq!((ask("https", net::client::Trust::Only(pem.clone())).unwrap().status, ask("http", net::client::Trust::System).unwrap().status), (200, 200));
    assert!(ask("https", net::client::Trust::System).is_err());
    assert_eq!(why(h.s.call("PUT", "certificate", json!({ "on": true, "certificate": pem, "key": "nonsense" }))), "bad-certificate");
    h.s.call("PUT", "certificate", json!({ "on": false })).unwrap();
    until("back", || h.tap(1, 1) == 0 && h.s.terminal("GET", "getrequest?SN=unknown", "").0 == 200);
}

#[test]
fn events_of_genetec_are_heard() {
    let guid = "12345678-1234-1234-1234-123456789abc";
    let line = |r: String| format!("--GENETECBOUNDARY\r\nContent-type: text/json\r\n\r\n{{\"Rsp\":{{\"Status\":\"Ok\",\"Result\":{r}}}}}\r\n");
    let stream = line(format!("{{\"EventType\":\"AccessGranted\",\"SourceGuid\":\"{guid}\",\"Timestamp\":\"x\",\"Event\":{{}}}}")) + &line("{\"ConnectionId\":\"1\"}".into()) + &line(format!("{{\"AlarmTriggered\":{{\"AlarmGuid\":\"a\",\"SourceGuid\":\"{guid}\",\"SourceName\":\"Glass\"}}}}"));
    let count = Arc::new(AtomicUsize::new(0));
    let n = count.clone();
    let (events, _) = site::other_system(move |r| {
        if r.header("authorization") != "Basic bWU7YXBwOnB3" { return Response::text(403, "") }
        Response::new(200, "multipart/mixed", if n.fetch_add(1, Ordering::SeqCst) == 0 { stream.clone() } else { String::new() })
    });
    let port = events.port;
    let (l, seen) = site::other_system(move |r| {
        if r.path == "WebSdk/events" { let mut a = Response::text(301, ""); a.extra = format!("Location: http://localhost:{port}/WebSdk/streaming/events/1\r\n"); return a }
        Response::new(200, "text/json", r#"{"Rsp":{"Status":"Ok","Result":{}}}"#)
    });
    let h = House::new(1);
    let set = |types: &str| h.s.call("PUT", "genetec", json!({ "enabled": true, "hear": true, "types": types, "url": format!("http://127.0.0.1:{}/WebSdk", l.port), "user": "me", "appId": "app", "password": "pw", "events": {}, "doors": { h.doors[0].to_string(): { "entity": guid, "camera": "" } } }));
    assert_eq!(why(set("Access),x")), "bad-types");
    set("AccessGranted").unwrap();
    until("both events", || h.s.get("events?text=Genetec")["total"] == 2);
    let all = h.s.get("events?text=Genetec")["rows"].clone();
    assert_eq!((all[1]["event"].clone(), all[1]["door"].clone(), all[1]["note"].clone()), (json!(950), json!("V"), json!("AccessGranted")));
    assert_eq!((all[0]["event"].clone(), all[0]["class"].clone(), all[0]["note"].clone()), (json!(915), json!("alarm"), json!("Glass")));
    assert!(seen.lock().unwrap().iter().any(|r| r.1 == format!("event({guid},AccessGranted)")));
    assert_eq!(h.s.get("genetec")["hearing"], "on");
}

#[test]
fn after_a_restart_everything_goes_on() {
    let h = House::new(2);
    let z = h.zone("fire", json!({ "doors": [h.doors[0]] }));
    h.zone("area", json!({ "in": [h.doors[1]], "out": [], "rule": "none" }));
    h.s.post(&format!("zones/{z}/alarm"), json!({ "on": true }));
    let (s, people, sn) = (h.s, h.people.len() as i64, h.sn);
    let folder = s._d;
    // The old one ends when nothing holds it any more.
    let old = Arc::downgrade(&s.s);
    s.s.api("DELETE", "sessions", &Default::default(), &Value::Null, "").unwrap_err();
    drop(s.s);
    until("the end", || old.upgrade().is_none());
    let again = station::Station::open(folder.path(), vec![]).unwrap();
    let port = again.listen("127.0.0.1", 0).unwrap();
    let s = Site { s: again, token: s.token, port, _d: folder };
    until("the people at the terminal", || s.get("devices")[0]["waiting"] == 0 && s.get("devices")[0]["people"] == people && s.get("doors")[0]["sensor"] == 2);
    assert_eq!(s.post("tap", json!({ "sn": sn, "pin": "1", "door": 2 }))["event"], 0);
}
