//! A results database with nine months of made-up checks, for the tests of the trend screen and the
//! pictures of the guide: `history <file.db> <sample project's folder> <ko|en>`. The findings are those
//! of the sample project; nothing of the computer it runs on goes into the file.
use rusqlite::{params, Connection};
use seccore::api::call;
use seccore::engine::Engine;
use seccore::model::{Finding, Severity, Target};
use serde_json::{json, Value};
use std::path::Path;

const DAY: i64 = 86_400_000;

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let [file, sample, language] = &a[..] else { panic!("history <file.db> <folder> <ko|en>") };
    let en = language == "en";
    let l = |ko: &'static str, other: &'static str| if en { other } else { ko };
    let work = Path::new(file).with_extension("made");
    let e = Engine::open(&work, false, false).expect("a place for the work");
    let go = |m: &str, v: Value| call(&e, m, &v).unwrap_or_else(|x| panic!("{m}: {x}"));
    go("saveSettings", json!({ "settings": { "lookup": "off" } }));
    go("resultsDbSave", json!({ "config": { "on": true, "kind": "sqlite", "file": file } }));
    go("projectNew", json!({ "name": l("쇼핑몰 점검", "Shop check"), "file": work.join("shop.msec").to_string_lossy(), "discard": true, "replace": true }));

    // What there is to find: the sample, checked once.
    let target = |name: &str, kind: &str, address: &str| go("saveTarget", json!({ "target": { "name": name, "kind": kind, "address": address, "authorized": true, "options": {} } }))["id"].as_i64().unwrap();
    let real = target("sample", "source", sample);
    let scan = go("start", json!({ "id": real }))["scanId"].as_i64().unwrap();
    while e.store().scan(scan).unwrap()["state"] == "running" { std::thread::sleep(std::time::Duration::from_millis(50)) }
    let mut found: Vec<Finding> = e.store().findings(scan).unwrap().into_iter().filter(|f| f.severity > Severity::Info).collect();
    found.sort_by(|a, b| (&a.rule, &a.location).cmp(&(&b.rule, &b.location)));
    assert!(found.len() > 20, "the sample has {} findings", found.len());
    let looked = e.store().looked(scan).unwrap();
    e.store().delete_scan(scan).unwrap();
    go("deleteTarget", json!({ "id": real }));

    // Each defect has the check in which it came and the one in which it was gone; some came back.
    let steps = 14_i64;
    // Folders that are nowhere: only their names are shown.
    let named = |name: &str, address: &str| e.store().save_target(&Target { name: name.into(), kind: "source".into(), address: address.into(), options: json!({}), ..Default::default() }).unwrap();
    let app = named(l("쇼핑몰 앱", "Shop app"), r"C:\Projects\my-shop");
    let admin = named(l("관리자 도구", "Admin tools"), r"C:\Projects\admin-tools");
    let mut dates = vec![];
    for step in 0..steps {
        for (id, part) in [(app, 0), (admin, 1)] {
            if part == 1 && step % 2 == 1 { continue }
            let s = e.store();
            let scan = s.begin_scan(&s.target(id).unwrap()).unwrap();
            for (i, f) in found.iter().enumerate().filter(|(i, _)| (i % 3 == 2) == (part == 1)) {
                let i = i as i64;
                let born = if i % 5 < 3 { 0 } else { (i * 7) % 9 + 1 };
                let gone = if i % 4 == 0 { steps } else { born + 3 + (i * 5) % 11 };
                let back = if i % 13 == 6 { gone + 3 } else { steps };
                if (step >= born && step < gone) || step >= back { s.add_finding(scan, f).unwrap(); }
            }
            s.end_scan(scan, "done", "", &[], &looked).unwrap();
            dates.push((scan, step, part));
        }
    }
    // Every twenty days, at ten in the morning, the last three days ago.
    let now = seccore::util::now();
    let ten = now - now.rem_euclid(DAY) + 3_600_000;
    let db = Connection::open(work.join("work.db")).unwrap();
    for (scan, step, part) in &dates {
        let at = ten - 3 * DAY - (steps - 1 - step) * 20 * DAY + part * 5_400_000;
        db.execute("UPDATE scans SET started=?2, ended=?2+95000 WHERE id=?1", params![scan, at]).unwrap();
    }
    go("resultsDbSend", json!({}));
    let s = go("resultsDbRetry", json!({}));
    assert!(s["waiting"] == 0 && s["error"] == "", "{s}");
    Connection::open(file).unwrap().execute("UPDATE msc_scans SET computer='office-pc'", []).unwrap();

    // Who sees to what until when, what is accepted, and the goal.
    let project = go("resultsDbProjects", json!({}))["projects"][0]["id"].clone();
    let rows = go("resultsDbDefects", json!({ "project": project }))["rows"].as_array().unwrap().clone();
    let open: Vec<&Value> = rows.iter().filter(|r| r["state"] == "open").collect();
    let day = |n: i64| chrono::DateTime::from_timestamp_millis(now + n * DAY).unwrap().format("%Y-%m-%d").to_string();
    let people = [l("김보안", "Kim"), l("이개발", "Lee"), l("박운영", "Park")];
    let plan: Vec<Value> = open.iter().enumerate().filter(|(i, _)| i % 4 != 3).map(|(i, r)| json!({ "target": r["target"], "mark": r["mark"], "owner": people[i % 3], "due": day(if i % 6 == 1 { -9 } else { 7 + i as i64 * 3 }), "note": "" })).collect();
    go("resultsDbPlan", json!({ "project": project, "list": plan }));
    go("resultsDbPlan", json!({ "project": project, "target": "", "goal": { "most": 10, "level": "low", "due": day(60) } }));
    let last = open.last().expect("something open");
    go("resultsDbJudge", json!({ "project": project, "list": [{ "target": last["target"], "mark": last["mark"], "status": "accepted", "note": l("내부망에서만 씁니다", "Used on the internal network only") }] }));
    drop(e);
    drop(db);
    let _ = std::fs::remove_dir_all(&work);
}
