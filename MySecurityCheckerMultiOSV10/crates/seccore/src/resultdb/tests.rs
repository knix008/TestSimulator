use super::*;
use std::sync::Arc;

struct Bench { e: Arc<Engine>, dir: tempfile::TempDir }
fn bench() -> Bench {
    let dir = tempfile::tempdir().unwrap();
    let mut e = Engine::open(&dir.path().join("data"), false, false).unwrap();
    // As the program that runs on, but nothing happens by itself: each step is ours.
    Arc::get_mut(&mut e).unwrap().clocked = true;
    Bench { e, dir }
}
impl Bench {
    fn ask(&self, m: &str, a: Value) -> Result<Value> { crate::api::call(&self.e, m, &a) }
    fn go(&self, m: &str, a: Value) -> Value { self.ask(m, a).unwrap_or_else(|x| panic!("{m}: {x}")) }
    fn target(&self, name: &str) -> i64 { self.go("saveTarget", json!({ "target": { "name": name, "kind": "web", "address": format!("https://{name}.test/"), "authorized": true, "options": {} } }))["id"].as_i64().unwrap() }
    /// A finished check some days ago that found these: (rule, place, severity).
    fn check(&self, target: i64, days: i64, found: &[(&str, &str, Severity)], looked: &[&str]) -> i64 {
        let s = self.e.store();
        let t = s.target(target).unwrap();
        let id = s.begin_scan(&t).unwrap();
        for (rule, place, severity) in found { let mut f = Finding::of(rule, *place).evidence("Set-Cookie: a=1; 'quoted' \"값\" 🔒\0"); f.severity = *severity; f.mark(); s.add_finding(id, &f).unwrap(); }
        s.end_scan(id, "done", "", &[], &looked.iter().map(|t| t.to_string()).collect::<Vec<_>>()).unwrap();
        let at = now() - days * 86_400_000;
        s.db.execute("UPDATE scans SET started=?2, ended=?2+1000 WHERE id=?1", params![id, at]).unwrap();
        drop(s);
        keep(&self.e, id);
        id
    }
    fn project(&self) -> String { self.e.store().meta("id").unwrap() }
}
use Severity::*;

/// Everything there is to do with a results database, in whichever database.
fn whole(b: &Bench) {
    let p = b.project();
    let (shop, blog) = (b.target("shop"), b.target("blog"));
    let looked = ["web.csp", "web.hsts", "web.frame"];
    let first = b.check(shop, 40, &[("web.csp", "https://shop.test/", Medium), ("web.hsts", "https://shop.test/", High), ("web.csp", "https://shop.test/a", Medium)], &looked);
    b.check(blog, 35, &[("web.frame", "https://blog.test/", Low)], &looked);
    let second = b.check(shop, 10, &[("web.csp", "https://shop.test/", Medium), ("web.frame", "https://shop.test/", Critical)], &looked);
    assert_eq!(b.go("resultsDb", json!({}))["waiting"], 3);
    let s = b.go("resultsDbRetry", json!({}));
    assert!(s["waiting"] == 0 && s["error"] == "" && s["saved"].as_i64().unwrap() > 0, "{s}");

    // The course: the first check is the base, one was fixed twice over, one is new.
    let c = b.go("resultsDbTrend", json!({ "project": p, "unit": "check" }));
    let of = |k: &str| c["points"].as_array().unwrap().iter().map(|x| x[k].as_i64().unwrap()).collect::<Vec<_>>();
    assert_eq!((of("open"), of("added"), of("fixed")), (vec![3, 4, 3], vec![0, 0, 1], vec![0, 0, 2]), "{c:#}");
    assert_eq!((c["now"]["counts"]["critical"].as_i64(), c["now"]["fixed"].as_i64(), c["targets"][0]["before"].as_i64(), c["targets"][0]["open"].as_i64()), (Some(1), Some(2), Some(3), Some(2)));
    assert_eq!(c["now"]["meanFix"].as_i64().unwrap() / 86_400_000, 30);
    let weeks = b.go("resultsDbTrend", json!({ "project": p, "target": c["targets"][0]["key"], "unit": "week" }));
    assert!((6..=7).contains(&weeks["points"].as_array().unwrap().len()));

    // Two dates, and two results.
    let day = |n: i64| now() - n * 86_400_000;
    let d = b.go("resultsDbCompare", json!({ "project": p, "old": day(20), "new": day(0) }));
    assert_eq!(["new", "fixed", "same", "settled"].map(|k| d[k]["total"].as_i64().unwrap()), [1, 2, 2, 0]);
    assert!(d["new"]["rows"][0]["severity"] == "critical" && d["old"]["open"] == 4 && d["now"]["open"] == 3);
    let l = b.go("resultsDbList", json!({ "sort": "started", "down": false }));
    let uid = |n: usize| l["rows"][n]["uid"].as_str().unwrap().to_string();
    assert_eq!((l["total"].as_i64(), l["rows"][2]["counts"]["critical"].as_i64()), (Some(3), Some(1)));
    let d = b.go("resultsDbCompare", json!({ "project": p, "oldUid": uid(0), "newUid": uid(2) }));
    assert_eq!(["new", "fixed", "same"].map(|k| d[k]["total"].as_i64().unwrap()), [1, 2, 1]);

    // The list is looked through and turned in the database.
    let n = |a: Value| b.go("resultsDbList", a);
    assert_eq!(n(json!({ "search": "BLOG" }))["total"], 1);
    assert_eq!(n(json!({ "search": "100%" }))["total"], 0);
    assert_eq!(n(json!({ "sort": "found", "down": true, "limit": 1 }))["rows"][0]["uid"], uid(2));
    assert_eq!(n(json!({ "sort": "target", "down": false, "limit": 2, "offset": 1 }))["rows"].as_array().unwrap().len(), 2);
    assert_eq!(n(json!({ "from": day(20) }))["total"], 1);

    // Defects: who, until when, and what was decided; also here in the open project.
    let list = |b: &Bench| b.go("resultsDbDefects", json!({ "project": p }))["rows"].as_array().unwrap().clone();
    let all = list(b);
    assert_eq!(all.iter().filter(|x| x["state"] == "gone").count(), 2);
    let top = all[0].clone();
    assert!(top["severity"] == "critical" && !top["title"].as_str().unwrap().is_empty() && top["location"] == "https://shop.test/");
    let one = json!({ "target": top["target"], "mark": top["mark"] });
    let with = |more: Value| { let mut o = one.clone(); for (k, v) in more.as_object().unwrap() { o[k] = v.clone() } o };
    b.go("resultsDbPlan", json!({ "project": p, "list": [with(json!({ "owner": "운영팀", "due": "2020-01-01", "note": "헤더" }))] }));
    let was = b.go("resultsDbPlan", json!({ "project": p, "goal": { "most": 1, "level": "high", "due": "2030-01-01" } }));
    assert_eq!(was["before"], json!([null]));
    assert_eq!(b.ask("resultsDbPlan", json!({ "project": p, "goal": { "due": "tomorrow" } })).unwrap_err().code, "data");
    let c = b.go("resultsDbTrend", json!({ "project": p }));
    assert!(c["now"]["late"] == 1 && c["goal"]["most"] == 1 && c["goal"]["level"] == "high", "{c:#}");
    assert!(list(b)[0]["owner"] == "운영팀" && list(b)[0]["due"] == "2020-01-01");
    let was = b.go("resultsDbJudge", json!({ "project": p, "list": [with(json!({ "status": "accepted", "note": "내부망" }))] }));
    assert_eq!((was["before"][0]["status"].as_str(), b.go("resultsDbTrend", json!({ "project": p }))["now"]["open"].as_i64()), (Some("open"), Some(2)));
    let here = b.e.store().findings(second).unwrap();
    assert!(here.iter().any(|f| f.status == "accepted" && f.note == "내부망"));
    // Judged here, it is known there.
    std::thread::sleep(Duration::from_millis(5));
    let id = here.iter().find(|f| f.rule == "web.csp").unwrap().id;
    b.go("judge", json!({ "ids": [id], "status": "confirmed", "note": "본다" }));
    drain(&b.e).unwrap();
    assert!(list(b).iter().any(|x| x["status"] == "confirmed" && x["note"] == "본다"));

    // A target that is not followed any more.
    let key = c["targets"].as_array().unwrap().iter().find(|t| t["name"] == "blog").unwrap()["key"].clone();
    b.go("resultsDbPlan", json!({ "project": p, "target": key, "hidden": true }));
    assert_eq!(b.go("resultsDbTrend", json!({ "project": p }))["now"]["counts"]["low"], 0);
    b.go("resultsDbPlan", json!({ "project": p, "target": key, "hidden": false }));

    // Whole findings come back as they were, with a character that no database takes in a text.
    let f = b.go("resultsDbFinding", json!({ "uid": uid(2), "num": 1, "language": "ko" }));
    assert!(f["evidence"] == "Set-Cookie: a=1; 'quoted' \"값\" 🔒\0" && !f["fix"].as_str().unwrap().is_empty(), "{f}");

    // Sent twice there is still one; deleted here, it is still there and can be fetched.
    assert_eq!(b.go("resultsDbSend", json!({})), 3);
    drain(&b.e).unwrap();
    assert_eq!(n(json!({}))["total"], 3);
    assert_eq!(b.go("resultsDbLoad", json!({ "uid": uid(0) }))["scanId"], first);
    b.go("deleteScans", json!({ "ids": [first] }));
    let back = b.go("resultsDbLoad", json!({ "uid": uid(0) }))["scanId"].as_i64().unwrap();
    let s = b.e.store().scan(back).unwrap();
    assert!(back != first && s["targetId"] == shop && s["counts"]["high"] == 1, "{s}");
    assert_eq!(b.e.store().findings(back).unwrap().len(), 3);
    assert_eq!(b.go("resultsDbLoad", json!({ "uid": uid(0) }))["scanId"], back);
    // It is not sent as another one.
    assert_eq!(b.go("resultsDbSend", json!({ "scans": [back] })), 0);

    // More rows than one statement takes, and a text longer than its column.
    let many: Vec<String> = (0..450).map(|n| format!("https://shop.test/{n}/{}", "가".repeat(if n == 0 { 3000 } else { 3 }))).collect();
    b.check(shop, 1, &many.iter().map(|m| ("web.csp", m.as_str(), Medium)).collect::<Vec<_>>(), &looked);
    drain(&b.e).unwrap();
    assert_eq!(b.go("resultsDbTrend", json!({ "project": p, "unit": "check" }))["points"].as_array().unwrap().last().unwrap()["added"], 450);

    let projects = b.go("resultsDbProjects", json!({}));
    assert!(projects["projects"][0]["current"] == true && projects["projects"][0]["results"] == 4 && projects["projects"][0]["targets"].as_array().unwrap().len() == 2);
    assert_eq!(b.go("resultsDbDelete", json!({ "uids": [uid(1)] })), 1);
    assert_eq!(b.go("resultsDbDelete", json!({ "project": p })), 3);
    assert_eq!((n(json!({}))["total"].as_i64(), list(b).len()), (Some(0), 0));
}

#[test]
fn results_are_kept_in_a_file() {
    let b = bench();
    let s = b.go("resultsDb", json!({}));
    assert!(s["on"] == true && s["kind"] == "sqlite" && s["place"].as_str().unwrap().ends_with("results.db"));
    whole(&b);
}
/// SECCHECK_RESULTS_DB: addresses, one a line; SECCHECK_PASSWORD: the password of all of them.
#[test]
#[ignore = "needs running servers"]
fn results_are_kept_on_a_server() {
    for at in std::env::var("SECCHECK_RESULTS_DB").unwrap().lines() {
        let b = bench();
        let local = at.contains("LOCALDB#");
        let mut p = if local { Place { kind: "mssql".into(), host: "127.0.0.1".into(), database: at.split('/').next_back().unwrap().into(), ..Default::default() } } else { Place::read(at).unwrap() };
        p.any_certificate = true;
        let a = json!({ "config": p, "password": std::env::var("SECCHECK_PASSWORD").unwrap_or_default() });
        if !local {
            assert_eq!(b.ask("resultsDbTest", json!({ "config": p, "password": "wrong" })).unwrap_err().code, "refused", "{at}");
            assert_eq!(b.ask("resultsDbTest", a.clone()).unwrap_err().code, "db-unknown", "{at}");
            let mut made = a.clone();
            made["create"] = json!(true);
            println!("{}", b.go("resultsDbTest", made));
        }
        b.go("resultsDbSave", a.clone());
        println!("{at}: {}", b.go("resultsDbTest", json!({ "config": p })));
        whole(&b);
        println!("{at}: fine");
    }
}
#[test]
fn a_database_that_is_away_loses_nothing() {
    let b = bench();
    let t = b.target("shop");
    let lost = b.dir.path().join("share");
    std::fs::create_dir(&lost).unwrap();
    let file = lost.join("r.db");
    b.go("resultsDbSave", json!({ "config": { "on": true, "kind": "sqlite", "file": file } }));
    std::fs::remove_dir(&lost).unwrap();
    b.check(t, 1, &[("web.csp", "x", Medium)], &[]);
    assert_eq!(drain(&b.e).unwrap_err().code, "storage");
    let s = b.go("resultsDb", json!({}));
    assert!(s["waiting"] == 1 && s["error"].as_str().unwrap().starts_with("storage|"), "{s}");
    std::fs::create_dir(&lost).unwrap();
    assert_eq!(b.go("resultsDbRetry", json!({}))["waiting"], 0);
    // Off: nothing is kept, and nothing is sent.
    b.go("resultsDbSave", json!({ "config": { "on": false, "kind": "sqlite", "file": file } }));
    b.check(t, 0, &[], &[]);
    assert_eq!(b.go("resultsDb", json!({}))["waiting"], 0);
    assert_eq!(b.ask("resultsDbSend", json!({})).unwrap_err().code, "db-off");
}
#[test]
fn the_place_is_checked_and_the_password_stays_with_its_server() {
    let b = bench();
    let data = b.e.dir.clone();
    let wrong = |c: Value| b.ask("resultsDbSave", json!({ "config": c })).unwrap_err().code;
    assert_eq!(wrong(json!({ "kind": "sqlite", "file": data.join("SECURITY.db") })), "db-own");
    assert_eq!(wrong(json!({ "kind": "sqlite", "file": b.dir.path().join("a.msec") })), "db-own");
    assert_eq!(wrong(json!({ "kind": "sqlite", "file": "r.db" })), "db-path");
    assert_eq!(wrong(json!({ "kind": "sqlite", "file": b.dir.path().join("no").join("r.db") })), "no-folder");
    assert_eq!(wrong(json!({ "kind": "mysql", "host": "" })), "address");
    assert_eq!(wrong(json!({ "kind": "postgres", "host": "h", "database": "a\"; drop" })), "db-name");
    assert_eq!(wrong(json!({ "kind": "oracle", "host": "h" })), "data");
    let c = |host: &str| json!({ "on": true, "kind": "postgres", "host": host, "database": "r", "user": "u" });
    b.go("resultsDbSave", json!({ "config": c("db.local"), "password": "s3cret" }));
    assert!(b.go("resultsDb", json!({}))["hasPassword"] == true && !b.go("state", json!({})).to_string().contains("s3cret"));
    // The common way to change settings leaves it alone.
    b.go("saveSettings", json!({ "settings": { "resultsDb": c("evil.test") } }));
    assert_eq!(b.go("resultsDb", json!({}))["host"], "db.local");
    assert_eq!(b.go("resultsDbSave", json!({ "config": c("other.local") }))["hasPassword"], false);
    // A file that is something else stays as it is.
    let other = b.dir.path().join("notes.db");
    std::fs::write(&other, "not a database at all, just some notes that are long enough".repeat(20)).unwrap();
    assert_eq!(b.ask("resultsDbTest", json!({ "config": { "kind": "sqlite", "file": other } })).unwrap_err().code, "db-file");
    // From a newer program.
    let newer = b.dir.path().join("newer.db");
    rusqlite::Connection::open(&newer).unwrap().execute_batch("CREATE TABLE msc_info(item TEXT PRIMARY KEY, content TEXT); INSERT INTO msc_info VALUES('form','99')").unwrap();
    assert_eq!(b.ask("resultsDbTest", json!({ "config": { "kind": "sqlite", "file": newer } })).unwrap_err().code, "db-newer");
    assert_eq!(Place::read("postgres://u@h/r").unwrap().port, 5432);
    assert_eq!(Place::read("mysql://u@h").unwrap_err().code, "address");
}
#[test]
fn an_imported_list_is_a_line_of_its_own() {
    let b = bench();
    let t = b.target("shop");
    b.check(t, 2, &[("web.csp", "x", Medium)], &["web.csp"]);
    b.go("import", json!({ "id": t, "name": "a.csv", "text": "title,severity,location\nSQL injection,high,/login\n" }));
    drain(&b.e).unwrap();
    let c = b.go("resultsDbTrend", json!({ "project": b.project() }));
    assert!(c["now"]["open"] == 2 && c["points"][1]["fixed"] == 0, "{c:#}");
}
