//! The whole way over real connections: API, terminal, camera, the other systems.
use net::http::Response;
use serde_json::{json, Value};
use station::{Fail, Station};
use std::collections::HashMap;

mod site;
use site::{other_system, until, Site};

const JPEG: &str = "/9j/2wAAAAAA/9k=";

#[test]
fn a_person_goes_through_a_door() {
    let s = Site::new();
    let sn = s.post("devices/virtual", json!({ "name": "V", "doors": 2 }))["sn"].as_str().unwrap().to_string();
    let doors = s.get("doors");
    let group = s.post("groups", json!({ "name": "G", "doors": [{ "door": doors[0]["id"], "schedule": 1 }] }))["id"].clone();
    let p = json!({ "pin": "77", "name": "Kim\tPin=1", "card": "123", "password": "1234", "groups": [group], "consent": true, "photo": JPEG });
    let id = s.post("people", p.clone())["id"].clone();
    let settled = || s.get("devices")[0]["waiting"] == 0;
    until("the person at the terminal", settled);
    assert_eq!(s.get("devices")[0]["failed"], 0);
    let tap = |pin: &str, door: u32| s.post("tap", json!({ "sn": sn, "pin": pin, "door": door }))["event"].as_i64().unwrap();
    assert_eq!((tap("77", 1), tap("77", 2), tap("5", 1)), (0, 23, 27));
    let e = s.get("events?class=granted");
    assert_eq!((e["total"].as_i64(), e["rows"][0]["name"].as_str(), e["rows"][0]["method"].as_str()), (Some(1), Some("Kim Pin=1"), Some("face")));
    // Neither the photo nor the PIN is in the list of commands.
    let c = s.get(&format!("devices/{sn}/commands")).to_string();
    assert!(c.contains("@photo:") && !c.contains(JPEG) && !c.contains("1234"));
    // Taking the consent back takes the photo away, there too.
    let mut q = p; q["consent"] = json!(false); q.as_object_mut().unwrap().remove("photo");
    s.call("PUT", &format!("people/{id}"), q).unwrap();
    assert_eq!(s.get(&format!("people/{id}/photo")), Value::Null);
    until("the change", settled);
    assert_eq!(tap("77", 1), 0);
    assert_eq!(s.get("events?class=granted")["rows"][0]["method"], "card");
    s.call("DELETE", &format!("people/{id}"), Value::Null).unwrap();
    until("the removal", settled);
    assert_eq!(tap("77", 1), 27);
}

#[test]
fn an_unknown_terminal_waits() {
    let s = Site::new();
    let hello = "cdata?SN=ABC123&options=all&pushver=3.1.2&DeviceType=acc";
    assert_eq!(s.terminal("GET", hello, ""), (200, "OK".into()));
    assert_eq!(s.terminal("POST", "registry?SN=ABC123", "DeviceType=acc,~DeviceName=Face One,LockCount=2").0, 406);
    assert_eq!(s.terminal("POST", "cdata?SN=ABC123&table=rtlog", "time=2026-01-01 00:00:00\tpin=1\tevent=0").0, 403);
    assert_eq!(s.terminal("GET", "getrequest?SN=ABC123", "").0, 403);
    assert_eq!(s.terminal("GET", "getrequest?SN=../x", "").0, 400);
    s.post("devices/ABC123/approve", Value::Null);
    let (_, t) = s.terminal("POST", "registry?SN=ABC123", "LockCount=2");
    assert!(t.starts_with("RegistryCode="));
    assert!(s.terminal("GET", hello, "").1.starts_with("registry=ok"));
    assert_eq!((s.get("devices")[0]["model"].clone(), s.get("doors").as_array().unwrap().len()), (json!("Face One"), 2));
    // The same report twice is one event.
    for _ in 0..2 { assert_eq!(s.terminal("POST", "cdata?SN=ABC123&table=rtlog", "time=2026-01-01 00:00:00\tpin=9\teventaddr=2\tevent=27\tindex=4\r\n").1, "OK") }
    s.terminal("POST", "cdata?SN=ABC123&table=rtstate", "time=x\tsensor=0900\talarm=0002000000000000");
    let d = s.get("doors");
    assert_eq!((s.get("events")["total"].clone(), d[1]["sensor"].clone(), d[1]["alarm"].clone()), (json!(1), json!(2), json!(2)));
    s.post(&format!("doors/{}/open", d[1]["id"]), Value::Null);
    let all = s.terminal("GET", "getrequest?SN=ABC123", "").1;
    let open = all.lines().find(|l| l.contains("CONTROL DEVICE 01020105")).unwrap();
    let id = open.split(':').nth(1).unwrap();
    s.terminal("POST", "devicecmd?SN=ABC123", &format!("ID={id}&Return=-1&CMD=CONTROL DEVICE"));
    assert_eq!(s.get("devices")[0]["failed"], 1);
}

#[test]
fn an_attendance_terminal_reports() {
    let s = Site::new();
    s.terminal("GET", "cdata?SN=T1&options=all&pushver=2.4.1", "");
    s.post("devices/T1/approve", Value::Null);
    assert!(s.terminal("GET", "cdata?SN=T1&options=all&pushver=2.4.1", "").1.starts_with("GET OPTION FROM: T1"));
    assert_eq!(s.terminal("POST", "cdata?SN=T1&table=ATTLOG&Stamp=1", "5\t2026-01-02 08:00:00\t0\t15\t0\n6\t2026-01-02 08:01:00\t0\t1\t0\n").1, "OK: 2");
    assert_eq!(s.get("events")["total"], 2);
}

#[test]
fn who_may_do_what() {
    let s = Site::new();
    let no = |r: Result<Value, Fail>| r.unwrap_err().0;
    assert_eq!(no(s.s.api("GET", "people", &HashMap::new(), &Value::Null, "nonsense")), 401);
    s.post("operators", json!({ "name": "chief", "password": "chief chief", "role": "admin" }));
    s.post("operators", json!({ "name": "watch", "password": "watch watch", "role": "viewer" }));
    let login = |pw: &str| s.s.api("POST", "login", &HashMap::new(), &json!({ "name": "Watch", "password": pw }), "");
    let t = login("watch watch").unwrap()["token"].as_str().unwrap().to_string();
    let as_viewer = |m: &str, p: &str| s.s.api(m, p, &HashMap::new(), &json!({}), &t);
    assert!(as_viewer("GET", "events").is_ok());
    for (m, p) in [("POST", "people"), ("GET", "people/1/photo"), ("POST", "doors/1/open"), ("GET", "operators"), ("GET", "database"), ("PUT", "settings"), ("POST", "demo"), ("GET", "genetec")] { assert_eq!(no(as_viewer(m, p)), 403, "{m} {p}") }
    for _ in 0..5 { assert_eq!(no(login("wrong wrong")), 401) }
    assert_eq!(no(login("watch watch")), 429);
}

#[test]
fn a_camera_sees_who_comes() {
    let service = camera::Service::start(camera::Camera::new("Door cam", "admin", "secret", "test", camera::source::SIZE), "127.0.0.1", 0, 0, false).unwrap();
    let s = Site::new();
    let at = format!("http://127.0.0.1:{}/onvif/device_service", service.http);
    assert_eq!(s.call("POST", "cameras", json!({ "address": at, "login": "admin", "password": "wrong" })).unwrap_err().1, "camera-refused");
    let cam = s.post("cameras", json!({ "name": "C", "address": at, "login": "admin", "password": "secret" }))["id"].clone();
    assert!(!s.get("cameras").to_string().contains("secret"));
    assert!(s.get(&format!("cameras/{cam}/frame")).as_str().unwrap().starts_with("/9j/"));
    let sn = s.post("devices/virtual", json!({ "name": "V", "doors": 1 }))["sn"].clone();
    let door = s.get("doors")[0]["id"].clone();
    s.call("PUT", &format!("doors/{door}"), json!({ "name": "Main", "seconds": 5, "camera": cam })).unwrap();
    until("the terminal", || s.get("devices")[0]["waiting"] == 0 && s.get("devices")[0]["online"] == true);
    s.post("tap", json!({ "sn": sn, "pin": "5", "door": 1 }));
    until("the picture", || s.get("events")["rows"][0]["picture"] == 1);
    let id = s.get("events")["rows"][0]["id"].clone();
    assert!(s.get(&format!("events/{id}/picture")).as_str().unwrap().starts_with("/9j/"));
}

#[test]
fn events_reach_genetec() {
    let guid = "12345678-1234-1234-1234-123456789abc";
    let (l, seen) = other_system(move |r| {
        // base64 of "me;app:pw"
        if r.header("authorization") != "Basic bWU7YXBwOnB3" { return Response::text(403, "") }
        Response::new(200, "text/json", if r.path.contains("report/") { format!(r#"{{"Rsp":{{"Status":"Ok","Result":[{{"Guid":"{guid}","Name":"Lobby"}}]}}}}"#) } else { format!(r#"{{"Rsp":{{"Status":"Ok","Result":{{"Guid":"{guid}"}}}}}}"#) })
    });
    let s = Site::new();
    let sn = s.post("devices/virtual", json!({ "name": "V", "doors": 1 }))["sn"].clone();
    let door = s.get("doors")[0]["id"].to_string();
    let set = |pw: &str| s.call("PUT", "genetec", json!({ "enabled": true, "url": format!("http://127.0.0.1:{}/WebSdk/", l.port), "user": "me", "appId": "app", "password": pw, "events": { "denied": 501 }, "doors": { door.clone(): { "entity": guid, "camera": guid } } })).unwrap();
    set("wrong");
    assert_eq!(s.call("GET", "genetec/entities", Value::Null).unwrap_err().1, "genetec-refused");
    set("pw");
    assert_eq!(s.get("genetec/entities")["doors"][0]["name"], "Lobby");
    until("the terminal", || s.get("devices")[0]["online"] == true);
    s.post("tap", json!({ "sn": sn, "pin": "5", "door": 1 }));
    until("the custom event", || seen.lock().unwrap().iter().any(|r| r.0 == format!("POST WebSdk/events/RaiseCustomEvent/501/{guid}/V denied 5")));
    until("the bookmark", || seen.lock().unwrap().iter().any(|r| r.1.starts_with(&format!("AddCameraBookmark({guid},20"))));
    until("nothing waits", || s.get("genetec")["waiting"] == 0);
    s.post("people", json!({ "pin": "8", "name": "Leo Lee" }));
    assert_eq!((s.post("genetec/people", Value::Null)["sent"].clone(), s.post("genetec/people", Value::Null)["sent"].clone()), (json!(1), json!(0)));
    assert!(!s.get("genetec").to_string().contains("\"pw\""));
}

#[test]
fn the_assistant_with_and_without_a_service() {
    let s = Site::new();
    s.post("demo", json!({ "ko": true }));
    let ask = |q: &str| s.post("assistant", json!({ "question": q }));
    let a = ask("최근 14일간 문별 거부 횟수");
    assert_eq!((a["source"].as_str(), a["plan"]["by"].as_str(), a["plan"]["filters"]["class"].as_str()), (Some("rules"), Some("door"), Some("denied")));
    let sum: i64 = a["found"]["by"].as_array().unwrap().iter().map(|r| r["n"].as_i64().unwrap()).sum();
    assert!(sum > 0 && a["found"]["total"] == sum);
    assert_eq!(ask("개발팀 직원 목록")["found"]["total"], 2);
    // The plan of a service is checked like any other; what it is told holds no people.
    let plan = json!({ "view": "events", "by": "none", "class": "denied", "from": "never", "door": "정문", "say": "정문의 거부 기록입니다.", "sql": "DROP TABLE" }).to_string();
    let (l, seen) = other_system(move |r| Response::new(200, "application/json", if r.path == "v1/messages" { json!({ "stop_reason": "end_turn", "content": [{ "type": "text", "text": plan }] }) } else { json!({ "choices": [{ "message": { "content": plan } }] }) }.to_string()));
    for kind in ["local", "anthropic"] {
        s.call("PUT", "ai", json!({ "kind": kind, "url": format!("http://127.0.0.1:{}/v1", l.port), "model": "m", "key": "k" })).unwrap();
        let a = ask("정문 거부");
        assert_eq!((a["source"].as_str(), a["plan"]["filters"].clone(), a["problem"].as_str()), (Some("ai"), json!({ "class": "denied", "door": "정문" }), Some("")));
    }
    assert!(!seen.lock().unwrap().iter().any(|r| r.2.contains("김하늘")));
    // Not reachable: the rules answer, and it is said.
    s.call("PUT", "ai", json!({ "kind": "local", "url": "http://127.0.0.1:9/v1", "model": "m" })).unwrap();
    let a = ask("어제 기록");
    assert!(a["source"] == "rules" && a["problem"] != "");
}

/// A local SQL Server without a network port is reached through its pipe.
#[cfg(windows)]
fn relay(pipe: String) -> u16 {
    let (tell, port) = std::sync::mpsc::channel();
    std::thread::spawn(move || tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        tell.send(l.local_addr().unwrap().port()).unwrap();
        loop {
            let (mut s, _) = l.accept().await.unwrap();
            let pipe = pipe.clone();
            tokio::spawn(async move {
                use tokio::io::{AsyncReadExt, AsyncWriteExt};
                let Ok(p) = tokio::net::windows::named_pipe::ClientOptions::new().open(&pipe) else { return };
                let ((mut from, mut to), (mut pipe_from, mut pipe_to)) = (s.split(), tokio::io::split(p));
                // Through a pipe the server wants every packet in one piece.
                let there = async {
                    loop {
                        let mut b = vec![0u8; 5];
                        from.read_exact(&mut b).await?;
                        let rest = if (0x14..=0x17).contains(&b[0]) && b[1] == 3 { usize::from(u16::from_be_bytes([b[3], b[4]])) } else { usize::from(u16::from_be_bytes([b[2], b[3]])) - 5 };
                        b.resize(5 + rest, 0);
                        from.read_exact(&mut b[5..]).await?;
                        pipe_to.write_all(&b).await?;
                    }
                    #[allow(unreachable_code)]
                    Ok::<(), std::io::Error>(())
                };
                tokio::select! { _ = there => {} _ = tokio::io::copy(&mut pipe_from, &mut to) => {} }
            });
        }
    }));
    port.recv().unwrap()
}

/// STATION_TEST_FLOW: addresses of empty databases (without it: a file), each followed by "|pipe" where it has one.
/// Every kind of question the program asks, on the real engines.
#[test]
fn the_same_on_every_engine() {
    for a in std::env::var("STATION_TEST_FLOW").unwrap_or("sqlite:main.db".into()).split_whitespace() {
        let (a, pipe) = a.split_once('|').unwrap_or((a, ""));
        #[cfg(windows)]
        let a = if pipe.is_empty() { a.to_string() } else { a.replace("PORT", &relay(pipe.into()).to_string()) };
        println!("{}", station::db::shown(&a));
        let d = tempfile::tempdir().unwrap();
        // Also as the standby of the usual file, and back.
        let s = Station::open(d.path(), vec![a.to_string(), "sqlite:spare.db".into()]).unwrap();
        let port = s.listen("127.0.0.1", 0).unwrap();
        let v = s.api("POST", "login", &HashMap::new(), &json!({ "name": "Admin", "password": "admin" }), "").unwrap();
        let s = Site { s, token: v["token"].as_str().unwrap().into(), port, _d: d };
        // It is this engine that is used, not the spare one.
        let used = s.get("database");
        assert!(used["active"] == station::db::shown(&a), "{used}");
        s.post("demo", json!({ "ko": true }));
        until("the people at the terminal", || s.get("devices")[0]["waiting"] == 0);
        let sn = s.get("devices")[0]["sn"].clone();
        assert_eq!(s.post("tap", json!({ "sn": sn, "pin": "1001", "door": 1 }))["event"], 0);
        let door = s.get("doors")[0]["id"].clone();
        assert_eq!(s.post("doors/hold", json!({ "on": true, "doors": [door], "minutes": 5 }))["doors"], 1);
        assert_eq!(s.get("doors")[0]["mode"], "force");
        s.post("doors/hold", json!({ "on": false, "doors": [] }));
        for p in ["live", "me", "people", "schedules", "groups", "doors", "cameras", "operators", "audit", "settings", "database", "genetec"] { s.get(p); }
        s.get(&format!("devices/{}/commands", sn.as_str().unwrap()));
        assert!(s.get("people").as_array().unwrap().iter().all(|p| p["hasPassword"] == 0));
        assert!(s.get("events?class=granted&hourFrom=08:00&hourTo=19:00&department=%EA%B0%9C%EB%B0%9C&text=1&door=%EC%A0%95%EB%AC%B8")["total"].as_i64().unwrap() > 5);
        assert!(s.get("attendance")[0]["first_at"].as_str().unwrap().len() == 19);
        let total = s.get("events")["total"].as_i64().unwrap();
        for q in ["문별 기록", "사람별 기록", "날짜별 기록", "시간대별 기록", "종류별 기록"] {
            let r = s.post("assistant", json!({ "question": q }));
            assert!(r["plan"]["by"] != "none" && r["found"]["by"].as_array().unwrap().iter().map(|x| x["n"].as_i64().unwrap()).sum::<i64>() <= total, "{r}");
        }
        assert_eq!(s.post("assistant", json!({ "question": "개발팀 직원 목록" }))["found"]["total"], 2);
        let id = s.get("people")[0]["id"].clone();
        s.call("PUT", &format!("people/{id}"), json!({ "pin": "1001", "name": "김하늘", "consent": true, "photo": JPEG, "password": "1234", "groups": [] })).unwrap();
        assert_eq!(s.get(&format!("people/{id}/photo")), JPEG);
        // Zones, visitors, working time: with their questions.
        let d = s.get("doors");
        for (kind, config) in [("area", json!({ "in": [d[0]["id"]], "out": [d[1]["id"]], "rule": "hard", "most": 5 })), ("interlock", json!({ "doors": [d[2]["id"], d[3]["id"]] })), ("lift", json!({ "door": d[1]["id"], "floors": [{ "name": "1" }] })), ("fire", json!({ "doors": [d[3]["id"]], "points": [d[1]["id"]] }))] { s.post("zones", json!({ "name": kind, "kind": kind, "config": config })); }
        until("the options", || s.get("devices")[0]["waiting"] == 0);
        let tap = |pin: &str, door: i64, floor: i64| s.post("tap", json!({ "sn": sn, "pin": pin, "door": door, "floor": floor }))["event"].as_i64().unwrap();
        assert_eq!((tap("1003", 1, 0), tap("1003", 1, 0), tap("1003", 2, 1)), (0, 24, 23));
        let zones = s.get("zones");
        let fire = zones.as_array().unwrap().iter().find(|z| z["kind"] == "fire").unwrap()["id"].clone();
        for on in [true, false] { s.post(&format!("zones/{fire}/alarm"), json!({ "on": on })); }
        assert!(s.get("zones").to_string().contains("1003"));
        let host = s.get("people")[1]["id"].clone();
        let v = s.post("visitors", json!({ "name": "G", "phone": "1", "host": host, "starts": "2026-01-01 10:00", "ends": "2099-01-01 10:00" }))["id"].clone();
        for what in ["arrive", "leave"] { s.post(&format!("visitors/{v}/{what}"), Value::Null); }
        let state = s.get("visitors").as_array().unwrap().iter().find(|x| x["id"] == v).unwrap()["state"].clone();
        assert_eq!((state.as_str(), s.get(&format!("visitors/{v}/phone"))), (Some("out"), json!("1")));
        // Locks, guards, plans, rules, lost cards, passes, chosen rights.
        s.post("lockdown", json!({ "on": true, "doors": [d[1]["id"]] }));
        assert_eq!((s.get("doors")[1]["mode"].clone(), tap("1003", 2, 1)), (json!("lock"), 903));
        s.post("lockdown", json!({ "on": false }));
        s.call("PUT", &format!("doors/{}", d[1]["id"]), json!({ "name": d[1]["name"], "seconds": 5, "camera": 0, "rule": { "ways": ["card", "face"], "two": true } })).unwrap();
        assert_eq!(s.get("doors")[1]["rule"]["two"], true);
        s.call("PUT", &format!("doors/{}", d[1]["id"]), json!({ "name": d[1]["name"], "seconds": 5, "camera": 0, "rule": {} })).unwrap();
        let guard = zones.as_array().unwrap().iter().find(|z| z["kind"] == "guard").unwrap()["id"].clone();
        for on in [true, false] { s.post(&format!("zones/{guard}/guard"), json!({ "on": on })); }
        let plan = s.post("plans", json!({ "name": "P", "spots": [{ "kind": "door", "id": d[0]["id"], "x": 1, "y": 2 }], "picture": JPEG }))["id"].clone();
        assert_eq!(s.get(&format!("plans/{plan}/picture")), JPEG);
        s.post("rules", json!({ "name": "R", "active": true, "config": { "events": [913], "pause": 0, "does": [{ "kind": "lock", "door": d[1]["id"] }, { "kind": "mail", "to": "a@example.com" }] } }));
        s.post("blocked", json!({ "card": "700999", "reason": "lost" }));
        assert_ne!(s.post("tap", json!({ "sn": sn, "card": "700999", "door": 1 }))["event"], 0);
        until("the rule", || s.get("doors")[1]["mode"] == "lock" && s.get("outbox")[0]["problem"] != "");
        let pass = s.post(&format!("people/{host}/pass"), json!({ "minutes": 10 }))["text"].clone();
        s.post("tap", json!({ "sn": sn, "qr": pass, "door": 1 }));
        s.post("operators", json!({ "name": "custom", "password": "custom custom", "role": "custom", "rights": { "events": 1 } }));
        assert!(s.get("operators").as_array().unwrap().iter().any(|o| o["rights"]["events"] == 1));
        s.post("leaves", json!({ "pin": "1002", "starts": "2026-01-01", "ends": "2026-01-02", "kind": "trip" }));
        s.call("PUT", "holidays", json!({ "holidays": [{ "day": "2026-01-01", "name": "N" }] })).unwrap();
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        assert!(s.get(&format!("attendance/report?from={today}&to={today}"))["people"].as_array().unwrap().len() > 6 && s.get("shifts")["leaves"].as_array().unwrap().len() == 1);
        assert_eq!(s.get(&format!("recordings?camera=1&day={today}"))["size"], 0);
        s.s.tidy().unwrap();
        let total = s.get("events")["total"].as_i64().unwrap();
        until("the standby", || s.get("database")["state"] == "ready");
        s.post("database/switch", Value::Null);
        assert_eq!((s.get("events")["total"].as_i64(), s.get(&format!("people/{id}/photo"))), (Some(total), json!(JPEG)));
        until("the standby again", || s.get("database")["state"] == "ready");
        s.post("database/switch", Value::Null);
        s.call("DELETE", &format!("devices/{}", sn.as_str().unwrap()), Value::Null).unwrap();
        s.call("DELETE", &format!("people/{id}"), Value::Null).unwrap();
        assert_eq!(s.get("people").as_array().unwrap().len(), 7);
    }
}

#[test]
fn accounts_can_be_changed() {
    let s = Site::new();
    let no = |r: Result<Value, Fail>| r.unwrap_err();
    let login = |s: &Site, n: &str, pw: &str| s.s.api("POST", "login", &HashMap::new(), &json!({ "name": n, "password": pw }), "");
    let told = |s: &Site| s.s.api("GET", "state", &HashMap::new(), &Value::Null, "").unwrap()["defaultLogin"].clone();
    assert_eq!(told(&s), true);
    // The own name alone, then the password as well.
    assert_eq!(no(s.call("PUT", "me", json!({ "old": "wrong", "name": "boss", "password": "" }))).1, "wrong-password");
    assert_eq!(no(s.call("PUT", "me", json!({ "old": "admin", "name": "boss", "password": "short" }))).1, "password-short");
    s.call("PUT", "me", json!({ "old": "admin", "name": "Boss", "password": "" })).unwrap();
    let me = s.get("me");
    assert_eq!((told(&s), &me["name"], &me["defaultPassword"]), (json!(false), &json!("boss"), &json!(true)));
    s.call("PUT", "me", json!({ "old": "admin", "name": "boss", "password": "a better one" })).unwrap();
    assert_eq!(s.get("me")["defaultPassword"], false);
    assert!(login(&s, "admin", "admin").is_err() && login(&s, "boss", "admin").is_err() && login(&s, "boss", "a better one").is_ok());
    // Somebody else: name, role, password.
    s.post("operators", json!({ "name": "guard", "password": "guard guard", "role": "viewer" }));
    let find = |n: &str| s.get("operators").as_array().unwrap().iter().find(|o| o["name"] == n).unwrap()["id"].as_i64().unwrap();
    let id = find("guard");
    let t = login(&s, "guard", "guard guard").unwrap()["token"].as_str().unwrap().to_string();
    let as_guard = |p: &str| s.s.api("GET", p, &HashMap::new(), &Value::Null, &t);
    assert_eq!(no(as_guard("operators")).0, 403);
    s.call("PUT", &format!("operators/{id}"), json!({ "name": "guard", "password": "", "role": "admin" })).unwrap();
    assert!(as_guard("operators").is_ok(), "a role counts at once");
    s.call("PUT", &format!("operators/{id}"), json!({ "name": "night", "password": "night night", "role": "viewer" })).unwrap();
    assert_eq!(no(as_guard("me")).0, 401);
    assert!(login(&s, "night", "night night").is_ok());
    assert_eq!(no(s.call("PUT", &format!("operators/{id}"), json!({ "name": "boss", "password": "", "role": "viewer" }))).1, "name-taken");
    assert_eq!(no(s.call("PUT", &format!("operators/{}", find("boss")), json!({ "name": "boss", "password": "", "role": "viewer" }))).1, "own-role");
    // Forgotten: whoever has the folder makes admin / admin again.
    s.s.reset_admin().unwrap();
    assert!(login(&s, "admin", "admin").is_ok() && told(&s) == true);
}

/// Somebody is registered at the face terminal: the server learns of them, gives them a door, and
/// the terminal lets them in from then on.
#[test]
fn a_face_terminal_registers_somebody() {
    use terminal::device::{Device, Keep, Link};
    let s = Site::new();
    let server = format!("http://127.0.0.1:{}", s.port);
    let read = || Some(Box::new(|_: &[u8]| Some(vec![1.0f32])) as Box<dyn Fn(&[u8]) -> Option<Vec<f32>> + Send + Sync>);
    let d = Device::new("FACE1", "Face terminal", Some(&server), 1, Keep { read: read(), save: Some(Box::new(|_| {})), ..Keep::default() });
    let jpeg = [0xffu8, 0xd8, 0xff, 0xd9];
    d.register("5001", "Lee", vec![1.0], &jpeg);
    d.clone().run();
    until("waiting", || d.link() == Link::Waiting);
    assert_eq!(d.seen("5001", 1, "15"), 0, "by itself before a server has approved it");
    s.post("devices/FACE1/approve", json!({}));
    until("the person", || s.get("people")[0]["face"] == 1);
    let p = s.get("people")[0].clone();
    assert_eq!((p["pin"].as_str(), p["name"].as_str(), p["consent"].is_string()), (Some("5001"), Some("Lee"), true));
    assert_eq!(d.seen("5001", 1, "15"), 23, "no door yet");
    let door = s.get("doors")[0]["id"].clone();
    let g = s.post("groups", json!({ "name": "G", "doors": [{ "door": door, "schedule": 1 }] }))["id"].clone();
    s.call("PUT", &format!("people/{}", p["id"]), json!({ "pin": "5001", "name": "Lee", "groups": [g], "consent": true })).unwrap();
    until("the right", || d.decide("5001", 1) == 0);
    assert_eq!(d.seen("5001", 1, "15"), 0);
    until("the event", || s.get("events?class=granted")["total"] == 1);
    let e = s.get("events?class=granted")["rows"][0].clone();
    assert_eq!((e["name"].as_str(), e["method"].as_str()), (Some("Lee"), Some("face")));
    // A number that is somebody else's: no face changes hands.
    d.register("6001", "Mallory", vec![1.0], &jpeg);
    s.post("people", json!({ "pin": "6001", "name": "Owner", "groups": [], "consent": true }));
    until("the refusal", || s.get("audit").to_string().contains("photo-refused") || s.get("people").as_array().unwrap().iter().any(|p| p["name"] == "Mallory"));
    let all = s.get("people");
    assert!(all.as_array().unwrap().iter().filter(|p| p["name"] == "Owner").all(|p| p["face"] == 0));
    // Deleted at the server, deleted at the door.
    s.call("DELETE", &format!("people/{}", p["id"]), Value::Null).unwrap();
    until("forgotten", || !d.memory().faces.contains_key("5001"));
    assert_eq!(d.decide("5001", 1), 27);
    d.end();
}
