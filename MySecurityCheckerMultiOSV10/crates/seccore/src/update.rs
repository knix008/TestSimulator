//! What is known about vulnerabilities, kept up to date by itself: the downloaded data, the list of
//! what is being exploited, and what became known since the last check about the very libraries and
//! programs that were found then. Those targets are worth another check. Only names and versions of
//! libraries ever leave this computer, as in a check.
use crate::engine::Engine;
use crate::error::{err, Error, Result};
use crate::model::Target;
use crate::util::now;
use crate::vulndb::{self, Program, NVD};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;
/// The NVD's list of changes goes eight days back.
const NVD_REACH: i64 = 7 * DAY;
/// Once a year is the longest interval.
pub const LONGEST: i64 = 8760;

#[derive(Default)]
pub struct Updater {
    busy: AtomicBool,
    step: Mutex<String>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
struct Kept {
    /// When it was last tried, and when everything was reached.
    tried: i64,
    done: i64,
    error: String,
    /// The newest change that is here, by set.
    marks: BTreeMap<String, i64>,
    /// The date of the NVD's list of changes that was read last.
    nvd: String,
    log: Vec<Value>,
    open: Vec<Open>,
}
/// Something became known about a target since its last check.
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
struct Open {
    project: String,
    target: i64,
    name: String,
    at: i64,
    items: Vec<Item>,
    /// The user has seen these and wants no other check: only more of them bring it back.
    hidden: bool,
}
#[derive(Serialize, Deserialize, Clone, Default, PartialEq)]
#[serde(default)]
struct Item {
    /// "new": a vulnerability nobody knew then; "kev": one that was found then is exploited now.
    kind: String,
    id: String,
    name: String,
    version: String,
    title: String,
    severity: String,
}

/// A target as its last check saw it.
struct Seen {
    target: Target,
    at: i64,
    packages: BTreeSet<(String, String, String)>,
    programs: BTreeMap<(String, String), Program>,
    known: HashSet<String>,
    /// (number, name, version, title, severity) of findings that were not being exploited.
    calm: Vec<(String, String, String, String, String)>,
}

fn read(e: &Engine) -> Kept {
    e.store().setting("updates").and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}
fn write(e: &Engine, k: &Kept) -> Result<()> {
    e.store().set_setting("updates", &json!(k))
}
fn hours(settings: &Value, key: &str) -> i64 {
    settings[key].as_i64().unwrap_or(0).clamp(0, LONGEST)
}
fn step(e: &Engine, name: &str) -> Result<()> {
    if e.closing() { return err("stopped", "") }
    *e.updates.step.lock().unwrap_or_else(|p| p.into_inner()) = name.into();
    e.bus.send(json!({ "type": "updating", "step": name }));
    Ok(())
}
/// When it looks the next time; None: only when somebody asks.
fn next(settings: &Value, k: &Kept) -> Option<i64> {
    let h = hours(settings, "updateHours");
    if h == 0 || settings["lookup"] == "off" { return None }
    // What could not be reached is tried again sooner.
    Some(k.tried + if k.error.is_empty() { h } else { h.min(1) } * HOUR)
}

/// How often a target is checked by itself: its own interval, or the one of the settings.
pub fn every(settings: &Value, t: &Target) -> i64 {
    if t.every_hours < 0 { hours(settings, "scanHours") } else { t.every_hours.min(LONGEST) }
}

/// Whether something in these targets would be checked without being asked for.
pub fn by_itself(settings: &Value, targets: &[Target]) -> bool {
    targets.iter().any(|t| every(settings, t) > 0) || (!targets.is_empty() && settings["afterUpdate"] != "ask")
}

/// The targets of the open project that were not checked since something became known about them.
fn waiting(e: &Engine, k: &Kept) -> Vec<Open> {
    let s = e.store();
    let project = s.meta("id").unwrap_or_default();
    k.open.iter().filter(|o| o.project == project).filter_map(|o| {
        let t = s.target(o.target).ok()?;
        let again: bool = s.db.query_row("SELECT EXISTS(SELECT 1 FROM scans WHERE target_id=?1 AND started>=?2 AND state IN ('running','done'))", [o.target, o.at], |r| r.get(0)).unwrap_or(false);
        (!again).then(|| Open { name: t.name, ..o.clone() })
    }).collect()
}

pub fn state(e: &Engine) -> Value {
    let (settings, k) = (e.settings(), read(e));
    json!({
        "busy": e.updates.busy.load(SeqCst), "step": *e.updates.step.lock().unwrap_or_else(|p| p.into_inner()),
        "tried": k.tried, "done": k.done, "error": k.error, "next": next(&settings, &k), "log": k.log, "open": waiting(e, &k).into_iter().filter(|o| !o.hidden).collect::<Vec<_>>(),
    })
}

/// The clock: looks when it is time.
pub fn work(e: &Arc<Engine>, first: Instant) {
    if Instant::now() < first || e.updates.busy.load(SeqCst) || crate::project::is_aside(e) { return }
    let settings = e.settings();
    if next(&settings, &read(e)).is_some_and(|t| t <= now()) { let _ = run(e, false); }
}

/// Looks for news now.
pub fn run(e: &Arc<Engine>, by_hand: bool) -> Result<Value> {
    if e.settings()["lookup"] == "off" { return err("update-off", "") }
    if e.updates.busy.swap(true, SeqCst) { return err("updating", "") }
    let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| look(e, by_hand))).unwrap_or_else(|_| err("internal", "update"));
    e.updates.busy.store(false, SeqCst);
    e.bus.send(match &done { Ok(v) => v.clone(), Err(x) => json!({ "type": "updated", "byHand": by_hand, "error": x.to_string(), "sets": [], "kev": 0, "targets": [], "started": 0 }) });
    done
}

fn look(e: &Arc<Engine>, by_hand: bool) -> Result<Value> {
    let settings = e.settings();
    let online = settings["lookup"] == "online";
    let mut k = read(e);
    let mut errors: Vec<Error> = vec![];
    let mut got: Vec<(String, i64)> = vec![];
    let seen = seen(e)?;
    k.tried = now();

    step(e, "kev")?;
    let kev = vulndb::kev_news(e).unwrap_or_else(|x| { errors.push(x); vec![] });

    let sets: Vec<(String, i64)> = { let s = e.store(); vulndb::sets(&s)?.iter().filter_map(|v| Some((v["ecosystem"].as_str()?.to_string(), v["at"].as_i64()?))).collect() };
    for (set, at) in sets.iter().filter(|s| s.0 != NVD) {
        step(e, set)?;
        // A set from before there were updates: from a day before it was taken.
        let since = k.marks.get(set).copied().unwrap_or(at - DAY);
        match vulndb::refresh_set(e, set, since) {
            Ok((n, newest)) => { k.marks.insert(set.clone(), newest); if n > 0 { got.push((set.clone(), n)) } }
            Err(x) => errors.push(x),
        }
    }

    // The NVD: the downloaded data, and in online checks what is said about the programs found.
    let nvd = sets.iter().find(|s| s.0 == NVD).map(|s| s.1);
    let mut recent: HashMap<String, Vec<Value>> = HashMap::new();
    if nvd.is_some() || (online && seen.iter().any(|s| !s.programs.is_empty())) {
        step(e, NVD)?;
        let too_old = nvd.is_some_and(|at| at < now() - NVD_REACH);
        let took = (|| -> Result<()> {
            if too_old {
                got.push((NVD.into(), vulndb::download(e, NVD)?));
                return Ok(());
            }
            let mut mark = k.nvd.clone();
            if let Some((rows, ids)) = vulndb::nvd_changes(&mut mark)? {
                if nvd.is_some() { let n = vulndb::merge_nvd(e, &rows, &ids)?; if n > 0 { got.push((NVD.into(), n)) } }
                for (_, product, text) in rows { recent.entry(product).or_default().push(serde_json::from_str(&text)?) }
                forget(e, &recent)?;
            }
            if nvd.is_some() { vulndb::refresh_epss(e)? }
            k.nvd = mark;
            Ok(())
        })();
        if let Err(x) = took { errors.push(x) }
    }

    step(e, "targets")?;
    let mut news: Vec<Open> = vec![];
    let project = e.store().meta("id").unwrap_or_default();
    let asked = if online { ask(e, &seen).unwrap_or_else(|x| { errors.push(x); HashMap::new() }) } else { HashMap::new() };
    for s in &seen {
        let mut items: Vec<Item> = vec![];
        for (id, name, version, title, severity) in &s.calm {
            if kev.contains(id) { items.push(Item { kind: "kev".into(), id: id.clone(), name: name.clone(), version: version.clone(), title: title.clone(), severity: severity.clone() }) }
        }
        for p in &s.packages {
            let kept;
            let entries: &[Value] = if online { asked.get(p).map_or(&[], Vec::as_slice) } else { kept = vulndb::offline(&e.store(), &p.0, &p.1, &p.2)?; &kept };
            items.extend(entries.iter().filter_map(|v| {
                let mut ids: Vec<&str> = [&v["aliases"], &v["upstream"]].into_iter().flat_map(|l| l.as_array().into_iter().flatten()).filter_map(Value::as_str).collect();
                ids.insert(0, v["id"].as_str()?);
                let news = v["withdrawn"].is_null() && vulndb::stamp(v["modified"].as_str()?)? > s.at && !ids.iter().any(|i| s.known.contains(*i));
                news.then(|| Item { kind: "new".into(), id: ids.iter().find(|i| i.starts_with("CVE-")).unwrap_or(&ids[0]).to_string(), name: p.1.clone(), version: p.2.clone(), title: crate::util::clip(v["summary"].as_str().unwrap_or(""), 200), severity: vulndb::severity_of(v).0.name().into() })
            }));
        }
        for ((name, version), p) in &s.programs {
            // All there is about it when it was downloaded, else the changes of the last days.
            let kept = if nvd.is_some() { vulndb::nvd_kept(&e.store(), p.cpe)? } else { None };
            let list = kept.as_deref().or(recent.get(p.cpe).map(Vec::as_slice)).unwrap_or(&[]);
            items.extend(list.iter().filter_map(|c| {
                let id = c["id"].as_str()?;
                (vulndb::stamp(c["modified"].as_str()?)? > s.at && !s.known.contains(id) && p.judge(c) == Some(true)).then(|| Item { kind: "new".into(), id: id.into(), name: name.clone(), version: version.clone(), title: crate::util::clip(c["text"].as_str().unwrap_or(""), 200), severity: c["score"].as_f64().map_or("medium", |n| crate::model::Severity::from_score(n).name()).into() })
            }));
        }
        let mut told = HashSet::new();
        items.retain(|i| told.insert((i.id.clone(), i.name.clone(), i.version.clone())));
        if !items.is_empty() { news.push(Open { project: project.clone(), target: s.target.id, name: s.target.name.clone(), at: now(), items, hidden: false }) }
    }

    // What was told before is not told again; it stays until the target is checked.
    let before = waiting(e, &k);
    k.open.retain(|o| o.project != project);
    let mut fresh = vec![];
    for n in &news {
        let old = before.iter().find(|o| o.target == n.target);
        let more: Vec<Item> = n.items.iter().filter(|i| old.is_none_or(|o| !o.items.contains(i))).cloned().collect();
        if !more.is_empty() { fresh.push(Open { items: more.clone(), ..n.clone() }) }
        let mut items = old.map(|o| o.items.clone()).unwrap_or_default();
        items.extend(n.items.iter().filter(|i| !items.contains(i)).cloned().collect::<Vec<_>>());
        let hidden = more.is_empty() && old.is_some_and(|o| o.hidden);
        k.open.push(Open { items, hidden, ..n.clone() });
    }
    k.open.extend(before.into_iter().filter(|o| !news.iter().any(|n| n.target == o.target)));

    if errors.is_empty() { k.done = now() }
    k.error = errors.first().map(ToString::to_string).unwrap_or_default();
    let changed = !got.is_empty() || !kev.is_empty() || !fresh.is_empty();
    let names: Vec<Value> = fresh.iter().map(|o| json!({ "id": o.target, "name": o.name, "count": o.items.len() })).collect();
    let line = json!({ "at": now(), "byHand": by_hand, "sets": got, "kev": kev.len(), "targets": names, "error": k.error });
    // Hours without news, or without a network, are one line.
    let same = |l: &Value| !changed && l["error"] == line["error"] && l["sets"].as_array().is_some_and(Vec::is_empty) && l["kev"] == 0 && l["targets"].as_array().is_some_and(Vec::is_empty);
    if k.log.first().is_some_and(same) { k.log[0] = line } else { k.log.insert(0, line) }
    k.log.truncate(100);
    write(e, &k)?;

    // Looked at again by themselves when the user wants that; never in a project from elsewhere.
    let mut started = 0;
    if e.clocked && !e.store().foreign() {
        match settings["afterUpdate"].as_str() {
            Some("affected") => started = again(e, false)?,
            Some("all") if changed => started = again(e, true)?,
            _ => {}
        }
    }
    Ok(json!({ "type": "updated", "byHand": by_hand, "error": k.error, "sets": got, "kev": kev.len(), "targets": names, "started": started }))
}

/// Checks the targets with news again, or every target; how many were started.
pub fn again(e: &Arc<Engine>, all: bool) -> Result<i64> {
    let ids: HashSet<i64> = waiting(e, &read(e)).iter().filter(|o| !o.hidden).map(|o| o.target).collect();
    let targets: Vec<Target> = e.store().targets()?.into_iter().filter(|t| all || ids.contains(&t.id)).collect();
    let busy: HashSet<i64> = e.jobs().values().map(|j| j.target.id).collect();
    let mut n = 0;
    for t in targets.into_iter().filter(|t| !busy.contains(&t.id)) {
        match crate::scan::start(e, t) { Ok(_) => n += 1, Err(x) => e.bus.send(json!({ "type": "warning", "text": x.to_string() })) }
    }
    Ok(n)
}
/// The user has seen it and does not want another check of this target.
pub fn dismiss(e: &Engine, target: i64) -> Result<()> {
    let project = e.store().meta("id").unwrap_or_default();
    let mut k = read(e);
    for o in k.open.iter_mut().filter(|o| o.project == project && o.target == target) { o.hidden = true }
    write(e, &k)?;
    e.bus.send(json!({ "type": "changed", "what": "updates" }));
    Ok(())
}

/// Every target with the libraries and programs of its last check, as far as they were looked up.
fn seen(e: &Engine) -> Result<Vec<Seen>> {
    let s = e.store();
    let mut out = vec![];
    for target in s.targets()? {
        let last: Option<(i64, i64)> = s.db.query_row("SELECT id, started FROM scans WHERE target_id=?1 AND state='done' ORDER BY started DESC, id DESC LIMIT 1", [target.id], |r| Ok((r.get(0)?, r.get(1)?))).ok();
        let Some((scan, at)) = last else { continue };
        let looked: HashSet<String> = s.looked(scan)?.into_iter().collect();
        let (mut packages, mut programs) = (BTreeSet::new(), BTreeMap::new());
        for a in s.assets(scan)? {
            match a.kind.as_str() {
                k @ ("package" | "library") => {
                    if a.version.is_empty() || !looked.contains(if k == "package" { "vuln.system-package" } else { "vuln.package" }) { continue }
                    // "npm · MIT": the licence stands behind it.
                    packages.insert((a.detail.split(" · ").next().unwrap_or("").to_string(), a.name, a.version));
                }
                k @ ("program" | "software" | "database" | "port") => {
                    if !looked.contains(if k == "program" { "vuln.software" } else { "vuln.service" }) { continue }
                    // A port has the product and its version in one text.
                    let (name, version) = if k == "port" { match a.version.rsplit_once(' ') { Some((n, v)) => (n.to_string(), v.to_string()), None => continue } } else { (a.name, a.version) };
                    if let Some(p) = Program::of(&name, &version, target.kind == "host") { programs.insert((name, version), p); }
                }
                _ => {}
            }
        }
        let (mut known, mut calm) = (HashSet::new(), vec![]);
        for f in s.findings(scan)? {
            let of = |k: &str| f.params.get(k).cloned().unwrap_or_default();
            if !f.kev { if let Some(id) = f.ids.iter().find(|i| i.starts_with("CVE-")) { calm.push((id.clone(), of("name"), of("version"), f.title.clone(), f.severity.name().to_string())) } }
            known.extend(f.ids);
        }
        out.push(Seen { target, at, packages, programs, known, calm });
    }
    Ok(out)
}

/// What OSV says now about the libraries of all targets that the last checks did not know, by library.
fn ask(e: &Engine, seen: &[Seen]) -> Result<HashMap<(String, String, String), Vec<Value>>> {
    let keys: Vec<(String, String, String)> = seen.iter().flat_map(|s| s.packages.iter().cloned()).collect::<BTreeSet<_>>().into_iter().collect();
    let hits = vulndb::ask_osv(&keys, |_| if e.closing() { err("stopped", "") } else { Ok(()) })?;
    // Changed after a check that did not have it: only those are read in full.
    let wanted: Vec<&(String, String, usize)> = hits.iter().filter(|(id, modified, i)| vulndb::stamp(modified).is_some_and(|m| seen.iter().any(|s| s.at < m && s.packages.contains(&keys[*i]) && !s.known.contains(id)))).collect();
    let mut entries: HashMap<&str, Value> = HashMap::new();
    let mut out: HashMap<_, Vec<Value>> = HashMap::new();
    for (id, modified, i) in wanted {
        if !entries.contains_key(id.as_str()) {
            if entries.len() >= 500 || e.closing() { break }
            let v = crate::http::service_json(&vulndb::at(&format!("https://api.osv.dev/v1/vulns/{id}")), &[], None, 30)?;
            // The next check reads it from here, not the older one that may be kept.
            e.store().cache(&format!("osv/{id}"), &v.to_string())?;
            entries.insert(id, v);
        }
        let mut v = entries[id.as_str()].clone();
        if v["modified"].is_null() { v["modified"] = json!(modified) }
        out.entry(keys[*i].clone()).or_default().push(v);
    }
    Ok(out)
}
/// Answers of the NVD kept for a few days are old when it changed a record of the product since.
fn forget(e: &Engine, recent: &HashMap<String, Vec<Value>>) -> Result<()> {
    let s = e.store();
    for (product, list) in recent {
        let Some(newest) = list.iter().filter_map(|v| vulndb::stamp(v["modified"].as_str()?)).max() else { continue };
        let start = format!("nvd/2/{product}:");
        s.db.execute("DELETE FROM cache WHERE substr(key, 1, ?2)=?1 AND at<?3", rusqlite::params![start, start.chars().count() as i64, newest])?;
    }
    Ok(())
}

/// Runs in its own thread from `Engine::open`.
pub fn clock(e: &Arc<Engine>) {
    let weak = Arc::downgrade(e);
    std::thread::spawn(move || {
        let first = Instant::now() + Duration::from_secs(45);
        while let Some(e) = weak.upgrade().filter(|e| !e.closing()) {
            work(&e, first);
            drop(e);
            std::thread::sleep(Duration::from_secs(2));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Asset, Finding, Severity};
    use std::io::{Read, Write};

    /// The public services, played by this test: address (without https://) → answer. What is not there is 404.
    type Pages = Mutex<HashMap<String, Vec<u8>>>;
    fn services() -> &'static Pages {
        static PAGES: std::sync::OnceLock<Pages> = std::sync::OnceLock::new();
        PAGES.get_or_init(|| {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            vulndb::TEST_SERVICES.set(format!("http://{}", l.local_addr().unwrap())).unwrap();
            std::thread::spawn(move || for c in l.incoming().flatten() {
                std::thread::spawn(move || {
                    let mut c = c;
                    let (mut got, mut part) = (Vec::new(), [0; 4096]);
                    let head = loop {
                        let n = c.read(&mut part).unwrap_or(0);
                        if n == 0 { return }
                        got.extend(&part[..n]);
                        if let Some(at) = got.windows(4).position(|w| w == b"\r\n\r\n") { break at + 4 }
                    };
                    let text = String::from_utf8_lossy(&got[..head]).to_string();
                    let long: usize = text.to_lowercase().lines().find_map(|l| l.strip_prefix("content-length:").and_then(|v| v.trim().parse().ok())).unwrap_or(0);
                    while got.len() < head + long { let n = c.read(&mut part).unwrap_or(0); if n == 0 { break } got.extend(&part[..n]) }
                    let path = text.split(' ').nth(1).unwrap_or("").trim_start_matches('/').split('?').next().unwrap_or("").to_string();
                    let page = services().lock().unwrap().get(&path).cloned();
                    let (status, body) = page.map_or(("404 Not Found", b"{}".to_vec()), |b| ("200 OK", b));
                    let _ = c.write_all(format!("HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", body.len()).as_bytes()).and_then(|()| c.write_all(&body));
                });
            });
            Mutex::default()
        })
    }
    /// One test at a time has the services.
    static TURN: Mutex<()> = Mutex::new(());
    fn serve(l: &[(&str, Vec<u8>)]) {
        let mut p = services().lock().unwrap();
        for (k, v) in l { p.insert((*k).into(), v.clone()); }
    }
    const KEV: &str = "www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";
    const OSV: &str = "osv-vulnerabilities.storage.googleapis.com";
    const FEED: &str = "nvd.nist.gov/feeds/json/cve/2.0/nvdcve-2.0-modified";
    fn kev(l: &[&str]) -> Vec<u8> { json!({ "vulnerabilities": l.iter().map(|c| json!({ "cveID": c })).collect::<Vec<_>>() }).to_string().into_bytes() }
    fn day(ago: i64) -> String { chrono::DateTime::from_timestamp_millis(now() - ago * DAY).unwrap().format("%Y-%m-%dT%H:%M:%S.123456Z").to_string() }
    fn entry(id: &str, aliases: &[&str], ago: i64) -> Value {
        json!({ "id": id, "aliases": aliases, "modified": day(ago), "summary": format!("About {id}"), "database_specific": { "severity": "HIGH" }, "affected": [{ "package": { "ecosystem": "npm", "name": "lodash" }, "ranges": [{ "type": "SEMVER", "events": [{ "introduced": "0" }, { "fixed": "4.17.21" }] }] }] })
    }
    fn zipped(l: &[Value]) -> Vec<u8> {
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
        for v in l { z.start_file(format!("{}.json", v["id"].as_str().unwrap()), zip::write::SimpleFileOptions::default()).unwrap(); z.write_all(v.to_string().as_bytes()).unwrap(); }
        z.finish().unwrap().into_inner()
    }
    fn gz(v: &Value) -> Vec<u8> { let mut g = flate2::write::GzEncoder::new(vec![], flate2::Compression::fast()); g.write_all(v.to_string().as_bytes()).unwrap(); g.finish().unwrap() }

    struct Place { e: Arc<Engine>, dir: std::path::PathBuf }
    impl Drop for Place { fn drop(&mut self) { self.e.close(); let _ = std::fs::remove_dir_all(&self.dir); } }
    /// An engine with one target whose last check, two days ago, found these things.
    fn place(clock: bool, assets: &[(&str, &str, &str, &str)], looked: &[&str]) -> (Place, i64) {
        let dir = std::env::temp_dir().join(format!("seccore-update-{}", crate::util::random_id()));
        std::fs::create_dir_all(dir.join("code")).unwrap();
        let e = Engine::open(&dir.join("data"), false, clock).unwrap();
        let s = e.store();
        s.db.execute("INSERT INTO kev VALUES('CVE-1999-0001')", []).unwrap();
        let id = s.save_target(&Target { name: "app".into(), kind: "source".into(), address: dir.join("code").to_string_lossy().into(), options: json!({ "history": false }), ..Default::default() }).unwrap();
        let scan = s.begin_scan(&s.target(id).unwrap()).unwrap();
        drop(s);
        let list: Vec<Asset> = assets.iter().map(|a| Asset { kind: a.0.into(), name: a.1.into(), version: a.2.into(), location: "x".into(), detail: a.3.into() }).collect();
        e.store().add_assets(scan, &list).unwrap();
        let mut f = Finding::new("vuln.package", Severity::High, "package-lock.json").param("name", "lodash").param("version", "4.17.20").param("key", "k");
        f.ids = vec!["CVE-2020-1".into(), "GHSA-known".into()];
        f.mark();
        let s = e.store();
        s.add_finding(scan, &f).unwrap();
        s.end_scan(scan, "done", "", &[], &looked.iter().map(ToString::to_string).collect::<Vec<_>>()).unwrap();
        s.db.execute("UPDATE scans SET started=?1, ended=?1", [now() - 2 * DAY]).unwrap();
        s.db.execute("UPDATE targets SET last_scan=?1", [now() - 2 * DAY]).unwrap();
        drop(s);
        (Place { e, dir }, id)
    }
    fn items(e: &Engine) -> Vec<(String, String)> {
        let mut l: Vec<_> = state(e)["open"].as_array().unwrap().iter().flat_map(|o| o["items"].as_array().unwrap().clone()).map(|i| (i["kind"].as_str().unwrap().to_string(), i["id"].as_str().unwrap().to_string())).collect();
        l.sort();
        l
    }
    fn two(a: &str, b: &str) -> (String, String) { (a.into(), b.into()) }

    #[test]
    fn what_became_known_since_the_last_check_is_told_once_and_ends_with_the_next_check() {
        let _turn = TURN.lock().unwrap_or_else(|p| p.into_inner());
        let (p, id) = place(false, &[("library", "lodash", "4.17.20", "npm · MIT"), ("library", "left-pad", "", "npm")], &["vuln.package"]);
        serve(&[
            (KEV, kev(&["CVE-1999-0001", "CVE-2020-1", "CVE-2030-9"])),
            // New, known under another name, known itself, unchanged since before the check, taken back.
            ("api.osv.dev/v1/querybatch", json!({ "results": [{ "vulns": [{ "id": "GHSA-new", "modified": day(1) }, { "id": "PYSEC-dup", "modified": day(1) }, { "id": "GHSA-known", "modified": day(0) }, { "id": "GHSA-old", "modified": day(3) }, { "id": "GHSA-gone", "modified": day(1) }] }] }).to_string().into_bytes()),
            ("api.osv.dev/v1/vulns/GHSA-new", entry("GHSA-new", &["CVE-2030-1"], 1).to_string().into_bytes()),
            ("api.osv.dev/v1/vulns/PYSEC-dup", entry("PYSEC-dup", &["CVE-2020-1"], 1).to_string().into_bytes()),
            ("api.osv.dev/v1/vulns/GHSA-gone", { let mut v = entry("GHSA-gone", &[], 1); v["withdrawn"] = json!(day(1)); v.to_string().into_bytes() }),
        ]);
        let r = run(&p.e, true).unwrap();
        assert_eq!((r["error"].as_str(), r["kev"].as_i64(), r["targets"][0]["count"].as_i64(), r["started"].as_i64()), (Some(""), Some(2), Some(2), Some(0)), "{r}");
        assert_eq!(items(&p.e), [two("kev", "CVE-2020-1"), two("new", "CVE-2030-1")]);
        let i = state(&p.e)["open"][0]["items"][1].clone();
        assert_eq!((i["name"].as_str(), i["version"].as_str(), i["severity"].as_str(), i["title"].as_str()), (Some("lodash"), Some("4.17.20"), Some("high"), Some("About GHSA-new")));
        // Nothing more the second time, but it is still open.
        let r = run(&p.e, false).unwrap();
        assert_eq!((r["kev"].as_i64(), r["targets"].as_array().unwrap().len()), (Some(0), 0), "{r}");
        assert_eq!((items(&p.e).len(), state(&p.e)["log"].as_array().unwrap().len()), (2, 2));
        run(&p.e, false).unwrap();
        assert_eq!(state(&p.e)["log"].as_array().unwrap().len(), 2, "looks without news are one line");
        // Put aside by the user: only something more brings it back.
        dismiss(&p.e, id).unwrap();
        run(&p.e, false).unwrap();
        assert!(items(&p.e).is_empty());
        assert_eq!(again(&p.e, false).unwrap(), 0);
        serve(&[("api.osv.dev/v1/querybatch", json!({ "results": [{ "vulns": [{ "id": "GHSA-new", "modified": day(1) }, { "id": "GHSA-more", "modified": day(0) }] }] }).to_string().into_bytes()), ("api.osv.dev/v1/vulns/GHSA-more", entry("GHSA-more", &[], 0).to_string().into_bytes())]);
        assert_eq!(run(&p.e, false).unwrap()["targets"][0]["count"], 1);
        assert_eq!(items(&p.e).len(), 3);
        // The next check ends it.
        let s = p.e.store();
        let scan = s.begin_scan(&s.target(id).unwrap()).unwrap();
        s.end_scan(scan, "done", "", &[], &[]).unwrap();
        drop(s);
        assert!(items(&p.e).is_empty());
    }

    #[test]
    fn a_downloaded_set_takes_only_what_changed() {
        let _turn = TURN.lock().unwrap_or_else(|p| p.into_inner());
        let (p, _) = place(false, &[("library", "lodash", "4.17.20", "npm")], &["vuln.package"]);
        p.e.change_settings(&json!({ "lookup": "offline" })).unwrap();
        let zip = format!("{OSV}/npm/all.zip");
        serve(&[(KEV, kev(&["CVE-1999-0001"])), (&zip, zipped(&[entry("GHSA-a", &["CVE-2020-1"], 9), entry("GHSA-b", &[], 9)]))]);
        assert_eq!(vulndb::download(&p.e, "npm").unwrap(), 2);
        let have = || { let s = p.e.store(); let mut q = s.db.prepare("SELECT id FROM osv WHERE ecosystem='npm' ORDER BY id").unwrap(); q.query_map([], |r| r.get::<_, String>(0)).unwrap().flatten().collect::<Vec<_>>() };
        assert_eq!(have(), ["GHSA-a", "GHSA-b"]);
        // One is new, one was taken back; the older one is not asked for.
        let list = format!("{OSV}/npm/modified_id.csv");
        let new = format!("{OSV}/npm/GHSA-c.json");
        serve(&[(&list, format!("{},GHSA-c\n{},GHSA-b\n{},GHSA-a\n", day(0), day(0), day(9)).into_bytes()), (&new, entry("GHSA-c", &[], 0).to_string().into_bytes())]);
        let r = run(&p.e, true).unwrap();
        assert_eq!((r["error"].as_str(), &r["sets"]), (Some(""), &json!([["npm", 1]])), "{r}");
        assert_eq!(have(), ["GHSA-a", "GHSA-c"]);
        assert_eq!(p.e.store().db.query_row("SELECT entries FROM osv_sets WHERE ecosystem='npm'", [], |r| r.get::<_, i64>(0)).unwrap(), 2);
        assert_eq!(items(&p.e), [two("new", "GHSA-c")]);
        assert_eq!(run(&p.e, true).unwrap()["sets"], json!([]), "nothing changed since");
        // Without a network the data stays, and the state says what is wrong.
        services().lock().unwrap().remove(&list);
        std::thread::sleep(Duration::from_millis(5));
        let r = run(&p.e, false).unwrap();
        assert!(r["error"].as_str().unwrap().contains("404"), "{r}");
        assert_eq!(have().len(), 2);
        let s = state(&p.e);
        assert!(s["next"].as_i64().unwrap() <= now() + HOUR && s["done"].as_i64() < s["tried"].as_i64());
    }

    #[test]
    fn a_release_of_debian_is_picked_out_of_the_whole() {
        let _turn = TURN.lock().unwrap_or_else(|p| p.into_inner());
        let (p, _) = place(false, &[], &[]);
        let of = |id: &str, eco: &str| json!({ "id": id, "modified": day(1), "affected": [{ "package": { "ecosystem": eco, "name": "openssl" }, "ranges": [] }] });
        let zip = format!("{OSV}/Debian/all.zip");
        serve(&[(&zip, zipped(&[of("D-11", "Debian:11"), of("D-12", "Debian:12"), of("D-12b", "Debian:12")]))]);
        // As an older version of the program left it.
        p.e.store().db.execute("INSERT INTO osv_sets VALUES('Debian:12', ?1, 1)", [now()]).unwrap();
        assert_eq!(vulndb::refresh_set(&p.e, "Debian:12", now()).unwrap().0, 2, "taken as a whole once");
        let list = format!("{OSV}/Debian/modified_id.csv");
        serve(&[(&list, format!("{},D-12\n", day(1)).into_bytes())]);
        assert_eq!(vulndb::refresh_set(&p.e, "Debian:12", now()).unwrap().0, 0);
    }

    #[test]
    fn changed_records_of_the_nvd_reach_programs() {
        let _turn = TURN.lock().unwrap_or_else(|p| p.into_inner());
        for online in [true, false] {
            let (p, _) = place(false, &[("port", "http", "nginx 1.20.1", ""), ("software", "Apache", "2.4.49", ""), ("software", "Something", "1.2", "")], &["vuln.service"]);
            let cve = |id: &str, cpe: &str, end: &str, ago: i64| json!({ "cve": { "id": id, "published": day(ago), "lastModified": day(ago).trim_end_matches('Z'), "descriptions": [{ "lang": "en", "value": format!("About {id}") }], "metrics": { "cvssMetricV31": [{ "cvssData": { "baseScore": 9.8 } }] }, "configurations": [{ "nodes": [{ "operator": "OR", "cpeMatch": [{ "vulnerable": true, "criteria": format!("cpe:2.3:a:{cpe}:*:*:*:*:*:*:*:*"), "versionEndExcluding": end }] }] }] } });
            let (meta, feed) = (format!("{FEED}.meta"), format!("{FEED}.json.gz"));
            serve(&[(KEV, kev(&["CVE-1999-0001"])), ("api.osv.dev/v1/querybatch", b"{\"results\":[]}".to_vec()), (&meta, format!("lastModifiedDate:{}\r\nsize:1\r\n", day(0)).into_bytes()),
                (&feed, gz(&json!({ "vulnerabilities": [cve("CVE-2030-1", "f5:nginx", "1.20.2", 1), cve("CVE-2030-2", "f5:nginx", "1.18.0", 1), cve("CVE-2030-3", "apache:http_server", "2.4.51", 5), cve("CVE-2030-4", "nobody:nothing", "9", 1)] })))]);
            {
                let s = p.e.store();
                if !online { s.db.execute("INSERT INTO osv_sets VALUES('NVD', ?1, 0)", [now() - DAY]).unwrap(); }
                s.cache("nvd/2/f5:nginx:1.20.1:*::false", "[]").unwrap();
                s.cache("nvd/2/apache:http_server:2.4.49:*::false", "[]").unwrap();
                s.db.execute("UPDATE cache SET at=?1", [now() - 2 * DAY]).unwrap();
            }
            if !online { p.e.change_settings(&json!({ "lookup": "offline" })).unwrap(); }
            let r = run(&p.e, true).unwrap();
            // The estimates are not played here; only the downloaded data asks for them.
            assert_eq!(r["error"], "", "{r}");
            assert_eq!(items(&p.e), [two("new", "CVE-2030-1")], "online: {online}");
            assert_eq!(state(&p.e)["open"][0]["items"][0]["severity"], "critical");
            assert_eq!(r["sets"], if online { json!([]) } else { json!([["NVD", 3]]) });
            let kept: Vec<String> = { let s = p.e.store(); let mut q = s.db.prepare("SELECT key FROM cache WHERE key LIKE 'nvd/2/%'").unwrap(); q.query_map([], |r| r.get(0)).unwrap().flatten().collect() };
            assert_eq!(kept, ["nvd/2/apache:http_server:2.4.49:*::false"], "an answer older than the change is asked again");
        }
    }

    #[test]
    fn a_concerned_target_is_checked_again_by_itself_when_the_user_wants_it() {
        let _turn = TURN.lock().unwrap_or_else(|p| p.into_inner());
        serve(&[(KEV, kev(&["CVE-1999-0001", "CVE-2020-1"])), ("api.osv.dev/v1/querybatch", b"{\"results\":[]}".to_vec())]);
        let scans = |e: &Engine| e.store().scans().unwrap().len();
        for (choice, foreign, want) in [("ask", false, 0), ("affected", true, 0), ("affected", false, 1), ("all", false, 2)] {
            let (p, _) = place(true, &[], &[]);
            let s = p.e.store();
            s.save_target(&Target { name: "other".into(), kind: "source".into(), address: p.dir.join("code").to_string_lossy().into(), options: json!({ "history": false }), ..Default::default() }).unwrap();
            if foreign { s.set_meta("~foreign", "1").unwrap() }
            drop(s);
            p.e.change_settings(&json!({ "afterUpdate": choice })).unwrap();
            let r = run(&p.e, false).unwrap();
            assert_eq!((r["targets"].as_array().unwrap().len(), r["started"].as_i64()), (1, Some(want)), "{choice} {foreign}: {r}");
            assert_eq!(scans(&p.e), 1 + want as usize);
            if want > 0 { assert!(items(&p.e).is_empty(), "a running check answers it") } else { assert_eq!(again(&p.e, false).unwrap(), 1, "asked for by hand") }
            while !p.e.jobs().is_empty() { std::thread::sleep(Duration::from_millis(30)) }
        }
    }

    #[test]
    fn intervals_follow_the_settings() {
        let _turn = TURN.lock().unwrap_or_else(|p| p.into_inner());
        let t = |h: i64| Target { every_hours: h, ..Default::default() };
        for (own, default, want) in [(0, 24, 0), (-1, 24, 24), (-1, 0, 0), (6, 24, 6), (99_999, 0, LONGEST)] { assert_eq!(every(&json!({ "scanHours": default }), &t(own)), want) }
        let k = Kept { tried: 1000 * HOUR, ..Default::default() };
        let bad = Kept { error: "timeout".into(), ..k.clone() };
        for (h, lookup, k, want) in [(6, "online", &k, Some(1006)), (6, "offline", &bad, Some(1001)), (0, "online", &k, None), (6, "off", &k, None)] { assert_eq!(next(&json!({ "updateHours": h, "lookup": lookup }), k), want.map(|n| n * HOUR)) }
        let (p, _) = place(false, &[], &[]);
        p.e.change_settings(&json!({ "lookup": "off" })).unwrap();
        assert_eq!(run(&p.e, true).unwrap_err().code, "update-off");
    }
}
