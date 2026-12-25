//! Known vulnerabilities. Packages: OSV (osv.dev), asked online or from sets downloaded beforehand.
//! Programs and services: NVD, by product and version. On top: CISA's list of what is being exploited
//! and the EPSS estimate. Only names and versions ever leave this computer.
use crate::cvss;
use crate::error::{Error, Result};
use crate::http::{service, service_json};
use crate::model::{Confidence, Finding, Severity};
use crate::scan::Job;
use crate::store::Store;
use crate::util::{clip, now};
use crate::version;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::io::Read;

/// What can be downloaded: the libraries of languages, the packages of systems, and programs (NVD).
pub const SETS: &[&str] = &["npm", "PyPI", "crates.io", "Go", "Maven", "NuGet", "Packagist", "RubyGems", "Hex", "Pub", "SwiftURL", "CRAN", "GitHub Actions", "Debian:11", "Debian:12", "Debian:13", "Ubuntu:22.04:LTS", "Ubuntu:24.04:LTS", "Alpine", "Rocky Linux", "AlmaLinux", NVD];
pub const NVD: &str = "NVD";
/// The set that has the entries of an ecosystem: some systems come with all versions together.
pub(crate) fn set_of(ecosystem: &str) -> &str {
    if SETS.contains(&ecosystem) { ecosystem } else { ecosystem.split(':').next().unwrap_or(ecosystem) }
}
fn part_of(ecosystem: &Value, set: &str) -> bool {
    ecosystem.as_str().is_some_and(|e| e == set || e.strip_prefix(set).is_some_and(|r| r.starts_with(':')))
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Package {
    pub ecosystem: String,
    pub name: String,
    pub version: String,
    /// The file or computer it was seen in.
    pub file: String,
}

pub(crate) fn severity_of(entry: &Value) -> (Severity, Option<f64>) {
    let score = entry["severity"].as_array().into_iter().flatten().filter_map(|s| { let v = s["score"].as_str()?; Some((v.starts_with("CVSS:3"), cvss::score(v)?)) }).max_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1))).map(|s| s.1);
    let said = entry["database_specific"]["severity"].as_str().or_else(|| entry["affected"][0]["ecosystem_specific"]["severity"].as_str()).or_else(|| entry["affected"][0]["ecosystem_specific"]["urgency"].as_str()).and_then(Severity::parse);
    match (said, score) {
        (Some(s), n) => (s, n),
        (None, Some(n)) => (Severity::from_score(n), Some(n)),
        _ => (Severity::Medium, None),
    }
}

/// One OSV entry about one package as a finding.
pub fn osv_finding(entry: &Value, p: &Package, rule: &str) -> Finding {
    let id = entry["id"].as_str().unwrap_or("?").to_string();
    let bad = id.starts_with("MAL-");
    let (mut severity, score) = severity_of(entry);
    if bad {
        severity = Severity::Critical;
    }
    let mut ids: Vec<String> = entry["aliases"].as_array().into_iter().flatten().chain(entry["upstream"].as_array().into_iter().flatten()).filter_map(|a| a.as_str().map(String::from)).collect();
    ids.insert(0, id.clone());
    // The CVE number first: it is the name everybody knows.
    ids.sort_by_key(|i| !i.starts_with("CVE-"));
    ids.dedup();
    let mut f = Finding::new(if bad { "vuln.malicious" } else { rule }, severity, p.file.clone()).confidence(Confidence::High).param("name", &p.name).param("version", &p.version).param("ecosystem", &p.ecosystem).param("id", &ids[0]).param("file", &p.file).param("key", format!("{}@{}", p.ecosystem, id));
    if let Some(v) = version::fixed(entry, &p.ecosystem, &p.name, &p.version) {
        f = f.param("fixed", v);
    }
    f.score = score;
    f.title = clip(entry["summary"].as_str().unwrap_or(""), 200);
    f.detail = clip(entry["details"].as_str().unwrap_or(""), 3000);
    f.cwe = entry["database_specific"]["cwe_ids"][0].as_str().unwrap_or("CWE-1395").into();
    f.refs = entry["references"].as_array().into_iter().flatten().filter_map(|r| r["url"].as_str()).filter(|u| u.starts_with("http")).take(8).map(String::from).collect();
    f.refs.insert(0, format!("https://osv.dev/vulnerability/{id}"));
    f.ids = ids;
    f.source = "OSV".into();
    f
}

/// The vulnerabilities of these packages, one finding for each package and vulnerability.
pub fn packages(job: &Job, list: &[Package], rule: &str) -> Result<Vec<Finding>> {
    let mode = job.lookup.as_str();
    let mut unique: BTreeMap<(String, String, String), Vec<&Package>> = BTreeMap::new();
    for p in list.iter().filter(|p| !p.version.is_empty()) {
        unique.entry((p.ecosystem.clone(), p.name.clone(), p.version.clone())).or_default().push(p);
    }
    if mode == "off" || unique.is_empty() {
        return Ok(vec![]);
    }
    let mut out = Vec::new();
    if mode == "offline" {
        let store = job.engine.store();
        let have: Vec<String> = sets(&store)?.into_iter().filter_map(|s| s["ecosystem"].as_str().map(String::from)).collect();
        let mut missing: Vec<&str> = unique.keys().map(|k| set_of(&k.0)).filter(|e| !have.iter().any(|h| h == e)).collect();
        missing.dedup();
        for m in missing {
            job.note("no-set", m);
        }
        for ((eco, name, version), places) in &unique {
            for entry in offline(&store, eco, name, version)? {
                out.extend(places.iter().map(|p| osv_finding(&entry, p, rule)));
            }
        }
        return Ok(collapse(out));
    }
    let keys: Vec<_> = unique.keys().cloned().collect();
    let hits = ask_osv(&keys, |done| { job.check()?; job.step("lookup", done, keys.len()); Ok(()) })?;
    let mut ids: Vec<String> = hits.iter().map(|h| h.0.clone()).collect();
    ids.sort();
    ids.dedup();
    let entries = details(job, &ids)?;
    for (id, _, i) in &hits {
        if let Some(entry) = entries.get(id).filter(|e| e["withdrawn"].is_null()) {
            out.extend(unique[&keys[*i]].iter().map(|p| osv_finding(entry, p, rule)));
        }
    }
    Ok(collapse(out))
}
/// What OSV has about each (ecosystem, name, version): the entry, when it was last changed, whose it is.
pub(crate) fn ask_osv(keys: &[(String, String, String)], mut step: impl FnMut(usize) -> Result<()>) -> Result<Vec<(String, String, usize)>> {
    let mut hits = Vec::new();
    for (n, part) in keys.chunks(500).enumerate() {
        step(n * 500)?;
        let mut ask: Vec<(usize, Option<String>)> = part.iter().enumerate().map(|(i, _)| (n * 500 + i, None)).collect();
        // Long answers come in pages.
        while !ask.is_empty() {
            let queries: Vec<Value> = ask.iter().map(|(i, token)| { let k = &keys[*i]; let mut q = json!({ "package": { "ecosystem": k.0, "name": k.1 }, "version": k.2 }); if let Some(t) = token { q["page_token"] = json!(t); } q }).collect();
            let a = service_json(&at("https://api.osv.dev/v1/querybatch"), &[], Some(&json!({ "queries": queries })), 60)?;
            let mut more = Vec::new();
            for ((i, _), r) in ask.iter().zip(a["results"].as_array().into_iter().flatten()) {
                hits.extend(r["vulns"].as_array().into_iter().flatten().filter_map(|v| Some((v["id"].as_str()?.to_string(), v["modified"].as_str().unwrap_or("").to_string(), *i))));
                if let Some(t) = r["next_page_token"].as_str() {
                    more.push((*i, Some(t.to_string())));
                }
            }
            ask = more;
        }
    }
    Ok(hits)
}

fn details(job: &Job, ids: &[String]) -> Result<HashMap<String, Value>> {
    let mut out = HashMap::new();
    let mut ask = Vec::new();
    {
        let store = job.engine.store();
        for id in ids {
            match store.cached(&format!("osv/{id}"), 7).and_then(|t| serde_json::from_str(&t).ok()) {
                Some(v) => { out.insert(id.clone(), v); }
                None => ask.push(id.clone()),
            }
        }
    }
    let total = ask.len();
    let got = job.pool(8, ask, |n, id| {
        job.step("details", n, total);
        service_json(&at(&format!("https://api.osv.dev/v1/vulns/{id}")), &[], None, 30).ok().map(|v| (id, v))
    });
    job.check()?;
    if got.len() < total {
        job.note("details-missing", total - got.len());
    }
    let store = job.engine.store();
    for (id, v) in got {
        store.cache(&format!("osv/{id}"), &v.to_string())?;
        out.insert(id, v);
    }
    Ok(out)
}

/// The same vulnerability is often in two databases (GHSA-… and PYSEC-…): one of them is enough.
fn collapse(list: Vec<Finding>) -> Vec<Finding> {
    let mut out: Vec<Finding> = Vec::new();
    let mut seen: HashMap<(String, String, String, String), usize> = HashMap::new();
    for f in list {
        let of = |id: &String| (f.location.clone(), f.params["name"].clone(), f.params["version"].clone(), id.clone());
        match f.ids.iter().find_map(|i| seen.get(&of(i)).copied()) {
            Some(at) => {
                let old = &mut out[at];
                if (old.title.is_empty() && !f.title.is_empty()) || (old.score.is_none() && f.score.is_some()) {
                    let ids = old.ids.clone();
                    *old = f.clone();
                    for i in ids {
                        if !old.ids.contains(&i) { old.ids.push(i); }
                    }
                }
            }
            None => {
                for i in &f.ids {
                    seen.insert(of(i), out.len());
                }
                out.push(f);
            }
        }
    }
    out
}

// ── offline sets ──

pub(crate) fn offline(store: &Store, ecosystem: &str, name: &str, version: &str) -> Result<Vec<Value>> {
    let mut q = store.db.prepare_cached("SELECT data FROM osv WHERE ecosystem=?1 AND package=?2")?;
    let rows = q.query_map(params![set_of(ecosystem), plain(ecosystem, name)], |r| r.get::<_, String>(0))?;
    let mut out = Vec::new();
    for t in rows {
        let entry: Value = serde_json::from_str(&t?)?;
        let hit = entry["affected"].as_array().into_iter().flatten().any(|a| a["package"]["ecosystem"] == ecosystem && a["package"]["name"].as_str().is_some_and(|n| plain(ecosystem, n) == plain(ecosystem, name)) && version::affected(a, ecosystem, version));
        if hit {
            out.push(entry);
        }
    }
    Ok(out)
}
/// PyPI treats "-", "_" and "." alike and ignores case.
pub fn plain(ecosystem: &str, name: &str) -> String {
    match ecosystem {
        "PyPI" => name.to_lowercase().replace(['_', '.'], "-"),
        "NuGet" | "Packagist" => name.to_lowercase(),
        _ => name.to_string(),
    }
}

const OSV_FILES: &str = "https://osv-vulnerabilities.storage.googleapis.com";
/// Where OSV keeps the files of a set. Those of a single release of Debian or Ubuntu were written for
/// the last time in 2024: the folder with every release goes on, and the release is picked out of it.
fn folder(set: &str) -> String {
    match set.split(':').next() { Some(whole @ ("Debian" | "Ubuntu")) => whole.into(), _ => set.replace(' ', "%20") }
}
/// The address itself; a test answers in place of the services.
#[cfg(not(test))]
pub(crate) fn at(url: &str) -> String { url.into() }
#[cfg(test)]
pub(crate) fn at(url: &str) -> String {
    match TEST_SERVICES.get() { Some(b) => format!("{b}/{}", url.split_once("://").map_or(url, |x| x.1)), None => url.into() }
}
#[cfg(test)]
pub(crate) static TEST_SERVICES: std::sync::OnceLock<String> = std::sync::OnceLock::new();

/// Downloads everything OSV knows about one ecosystem.
pub fn download(engine: &crate::engine::Engine, ecosystem: &str) -> Result<i64> {
    if !SETS.contains(&ecosystem) {
        return Err(Error::new("data", ecosystem));
    }
    if ecosystem == NVD { return download_nvd(engine) }
    let url = at(&format!("{OSV_FILES}/{}/all.zip", folder(ecosystem)));
    // Up to a gigabyte: not held in memory.
    let file = engine.dir.join(format!("download-{}.part", crate::util::random_id()));
    let done = (|| {
        let status = crate::http::service_file(&url, &file, 3600, 4 << 30)?;
        if status != 200 { return Err(Error::new("server", format!("{url}: {status}"))) }
        load_set(engine, ecosystem, std::io::BufReader::new(std::fs::File::open(&file)?))
    })();
    let _ = std::fs::remove_file(&file);
    done
}
pub fn load_set(engine: &crate::engine::Engine, ecosystem: &str, from: impl Read + std::io::Seek) -> Result<i64> {
    let mut zip = zip::ZipArchive::new(from).map_err(|e| Error::new("data", e))?;
    let (mut n, mut rows) = (0, Vec::new());
    begin_set(engine, ecosystem)?;
    for i in 0..zip.len() {
        if engine.closing() { return Err(Error::new("stopped", "")) }
        let file = zip.by_index(i).map_err(|e| Error::new("data", e))?;
        let mut text = String::new();
        if file.take(16 << 20).read_to_string(&mut text).is_err() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(&text) else { continue };
        let l = entry_rows(ecosystem, v);
        n += i64::from(!l.is_empty());
        rows.extend(l);
        if rows.len() >= 500 { stage(engine, ecosystem, &std::mem::take(&mut rows))? }
    }
    stage(engine, ecosystem, &rows)?;
    settle(engine, ecosystem, n)?;
    Ok(n)
}
// A whole set is written beside the old one, a part at a time: meanwhile the program goes on with the
// old one, and an interrupted download changes nothing.
fn aside(set: &str) -> String { format!("~{set}") }
fn begin_set(engine: &crate::engine::Engine, set: &str) -> Result<()> {
    engine.store().db.execute("DELETE FROM osv WHERE ecosystem=?1", [aside(set)])?;
    Ok(())
}
fn stage(engine: &crate::engine::Engine, set: &str, rows: &[Row]) -> Result<()> {
    let mut store = engine.store();
    let t = store.db.transaction()?;
    put_rows(&t, &aside(set), rows)?;
    t.commit()?;
    Ok(())
}
fn settle(engine: &crate::engine::Engine, set: &str, n: i64) -> Result<()> {
    let mut store = engine.store();
    let t = store.db.transaction()?;
    t.execute("DELETE FROM osv WHERE ecosystem=?1", [set])?;
    t.execute("UPDATE osv SET ecosystem=?1 WHERE ecosystem=?2", params![set, aside(set)])?;
    t.execute("INSERT OR REPLACE INTO osv_sets VALUES(?1,?2,?3)", params![set, now(), n])?;
    t.commit()?;
    store.cache(&format!("whole/{set}"), "1")
}
fn put_rows(t: &rusqlite::Connection, set: &str, rows: &[Row]) -> Result<()> {
    let mut q = t.prepare_cached("INSERT OR REPLACE INTO osv(id, ecosystem, package, data) VALUES(?1,?2,?3,?4)")?;
    for (id, package, data) in rows { q.execute(params![id, set, package, data])?; }
    Ok(())
}
/// One entry under every package of the set it is about; nothing when it is about none.
fn entry_rows(ecosystem: &str, mut v: Value) -> Vec<Row> {
        if !v["withdrawn"].is_null() { return vec![] }
        let mut names: Vec<String> = v["affected"].as_array().into_iter().flatten().filter(|a| part_of(&a["package"]["ecosystem"], ecosystem)).filter_map(|a| Some(plain(ecosystem, a["package"]["name"].as_str()?))).collect();
        names.sort();
        names.dedup();
        if names.is_empty() { return vec![] }
        if let Some(d) = v["details"].as_str() {
            v["details"] = json!(clip(d, 3000));
        }
        let id = v["id"].as_str().unwrap_or("").to_string();
        let text = v.to_string();
        names.into_iter().map(|name| (id.clone(), name, text.clone())).collect()
}
/// The entries of a downloaded set that OSV changed after `since`, brought up to date: how many, and
/// when the newest was changed. With too many of them the whole set is taken again.
pub(crate) fn refresh_set(engine: &crate::engine::Engine, set: &str, since: i64) -> Result<(i64, i64)> {
    // Taken from the old file of that release: everything since 2024 is missing.
    if folder(set) != set.replace(' ', "%20") && engine.store().cached(&format!("whole/{set}"), 36_500).is_none() { return Ok((download(engine, set)?, now() - 86_400_000)) }
    const PART: usize = 256 << 10;
    let range = format!("bytes=0-{}", PART - 1);
    let base = format!("{OSV_FILES}/{}", folder(set));
    let url = at(&format!("{base}/modified_id.csv"));
    let (status, b) = service(&url, &[("Range", &range)], None, 120, 256 << 20)?;
    if status != 200 && status != 206 { return Err(Error::new("server", format!("{url}: {status}"))) }
    let text = String::from_utf8_lossy(&b);
    // The last line of a part may be cut.
    let whole = if status == 206 && b.len() >= PART { text.rfind('\n').map_or("", |n| &text[..n]) } else { &text };
    let lines: Vec<(i64, &str)> = whole.lines().filter_map(|l| { let (t, id) = l.split_once(',')?; Some((stamp(t)?, id.trim())) }).collect();
    let Some(newest) = lines.first().map(|l| l.0) else { return Err(Error::new("data", url)) };
    let ids: Vec<&str> = lines.iter().take_while(|l| l.0 > since).map(|l| l.1).collect();
    if ids.is_empty() {
        engine.store().db.execute("UPDATE osv_sets SET at=?2 WHERE ecosystem=?1", params![set, now()])?;
        return Ok((0, newest));
    }
    if ids.len() > 400 || (ids.len() == lines.len() && whole.len() < b.len()) {
        download(engine, set)?;
        return Ok((ids.len() as i64, newest));
    }
    let (next, got, failed) = (std::sync::atomic::AtomicUsize::new(0), std::sync::Mutex::new(Vec::new()), std::sync::Mutex::new(None));
    std::thread::scope(|s| {
        for _ in 0..8 {
            s.spawn(|| loop {
                let Some(id) = ids.get(next.fetch_add(1, std::sync::atomic::Ordering::SeqCst)) else { return };
                if failed.lock().unwrap().is_some() || engine.closing() { return }
                match service_json(&at(&format!("{base}/{}.json", encode(id))), &[], None, 60) {
                    Ok(v) => got.lock().unwrap().push(v),
                    // Taken back: it is only removed here.
                    Err(e) if e.code == "not-found" => {}
                    Err(e) => *failed.lock().unwrap() = Some(e),
                }
            });
        }
    });
    if let Some(e) = failed.into_inner().unwrap_or_default() { return Err(e) }
    if engine.closing() { return Err(Error::new("stopped", "")) }
    let mut store = engine.store();
    let t = store.db.transaction()?;
    let mut n = 0;
    for id in &ids { n += (t.execute("DELETE FROM osv WHERE id=?1 AND ecosystem=?2", params![id, set])? > 0) as i64 }
    let (gone, mut put) = (n, 0);
    for v in got.into_inner().unwrap_or_default() { let l = entry_rows(set, v); put += i64::from(!l.is_empty()); put_rows(&t, set, &l)? }
    t.execute("UPDATE osv_sets SET at=?2, entries=MAX(0, entries+?3) WHERE ecosystem=?1", params![set, now(), put - gone])?;
    t.commit()?;
    Ok((put.max(gone), newest))
}
/// "2026-12-25T04:30:04.415362546Z" or without a zone (UTC), in milliseconds.
pub(crate) fn stamp(t: &str) -> Option<i64> {
    let base = chrono::NaiveDateTime::parse_from_str(t.get(..19)?, "%Y-%m-%dT%H:%M:%S").ok()?.and_utc().timestamp_millis();
    let part: String = t[19..].strip_prefix('.').unwrap_or("").chars().take_while(char::is_ascii_digit).chain("000".chars()).take(3).collect();
    Some(base + part.parse::<i64>().unwrap_or(0))
}
/// Every record of the NVD about a product this program knows, year by year, with the list of what is
/// exploited and the EPSS estimates: enough to look programs up without a network.
fn download_nvd(engine: &crate::engine::Engine) -> Result<i64> {
    use std::sync::{atomic::{AtomicI32, Ordering::SeqCst}, Mutex};
    let last: i32 = chrono::Utc::now().format("%Y").to_string().parse().unwrap_or(2026);
    // The feeds begin with 2002 and hold what came before as well.
    let (next, out, failed) = (AtomicI32::new(2002), Mutex::new(Vec::new()), Mutex::new(None));
    std::thread::scope(|s| {
        for _ in 0..3 {
            s.spawn(|| loop {
                let y = next.fetch_add(1, SeqCst);
                if y > last || failed.lock().unwrap().is_some() || engine.closing() { return }
                let url = format!("https://nvd.nist.gov/feeds/json/cve/2.0/nvdcve-2.0-{y}.json.gz");
                let work = || -> Result<Vec<Row>> {
                    let (status, b) = service(&at(&url), &[], None, 900, 1 << 30)?;
                    if status != 200 { return Err(Error::new("server", format!("{url}: {status}"))) }
                    Ok(nvd_feed(flate2::read::GzDecoder::new(&b[..]))?.0)
                };
                match work() { Ok(l) => out.lock().unwrap().extend(l), Err(e) => *failed.lock().unwrap() = Some(e) }
            });
        }
    });
    if let Some(e) = failed.into_inner().unwrap_or_default() { return Err(e) }
    if engine.closing() { return Err(Error::new("stopped", "")) }
    let n = keep_nvd(engine, &out.into_inner().unwrap_or_default())?;
    refresh_kev(engine)?;
    refresh_epss(engine)?;
    Ok(n)
}
/// Every estimate of today.
pub(crate) fn refresh_epss(engine: &crate::engine::Engine) -> Result<()> {
    let (status, b) = service(&at("https://epss.empiricalsecurity.com/epss_scores-current.csv.gz"), &[], None, 300, 64 << 20)?;
    if status == 200 { keep_epss(engine, flate2::read::GzDecoder::new(&b[..]))? }
    Ok(())
}
/// What the NVD changed in the last eight days: which records, and those about products known here.
/// None: nothing since `mark`, which becomes the feed's own date.
pub(crate) fn nvd_changes(mark: &mut String) -> Result<Option<(Vec<Row>, Vec<String>)>> {
    let base = "https://nvd.nist.gov/feeds/json/cve/2.0/nvdcve-2.0-modified";
    let (status, b) = service(&at(&format!("{base}.meta")), &[], None, 60, 1 << 20)?;
    if status != 200 { return Err(Error::new("server", format!("{base}.meta: {status}"))) }
    let day = String::from_utf8_lossy(&b).lines().find_map(|l| l.strip_prefix("lastModifiedDate:").map(|d| d.trim().to_string())).ok_or_else(|| Error::new("data", format!("{base}.meta")))?;
    if day == *mark { return Ok(None) }
    let (status, b) = service(&at(&format!("{base}.json.gz")), &[], None, 600, 1 << 30)?;
    if status != 200 { return Err(Error::new("server", format!("{base}.json.gz: {status}"))) }
    let out = nvd_feed(flate2::read::GzDecoder::new(&b[..]))?;
    *mark = day;
    Ok(Some(out))
}
/// Puts changed records into the downloaded NVD data; how many of them are about products known here.
pub(crate) fn merge_nvd(engine: &crate::engine::Engine, rows: &[Row], ids: &[String]) -> Result<i64> {
    let mut store = engine.store();
    let t = store.db.transaction()?;
    for id in ids { t.execute("DELETE FROM osv WHERE id=?1 AND ecosystem=?2", params![id, NVD])?; }
    put_rows(&t, NVD, rows)?;
    t.execute("UPDATE osv_sets SET at=?2, entries=(SELECT COUNT(DISTINCT id) FROM osv WHERE ecosystem=?1) WHERE ecosystem=?1", params![NVD, now()])?;
    t.commit()?;
    Ok(rows.iter().map(|r| &r.0).collect::<std::collections::HashSet<_>>().len() as i64)
}
/// (id, vendor:product, record)
pub(crate) type Row = (String, String, String);
fn keep_nvd(engine: &crate::engine::Engine, rows: &[Row]) -> Result<i64> {
    let n = rows.iter().map(|r| &r.0).collect::<std::collections::HashSet<_>>().len() as i64;
    begin_set(engine, NVD)?;
    for part in rows.chunks(500) { stage(engine, NVD, part)? }
    settle(engine, NVD, n)?;
    Ok(n)
}
fn keep_epss(engine: &crate::engine::Engine, text: impl Read) -> Result<()> {
    use std::io::BufRead;
    let mut store = engine.store();
    let t = store.db.transaction()?;
    for l in std::io::BufReader::new(text).lines() {
        let l = l?;
        let mut p = l.split(',');
        if let (Some(c), Some(Ok(n))) = (p.next().filter(|c| c.starts_with("CVE-")), p.next().map(str::parse::<f64>)) { t.execute("INSERT OR REPLACE INTO epss VALUES(?1,?2,?3)", params![c, n, now()])?; }
    }
    t.commit()?;
    Ok(())
}
/// The records of one feed about products known here, and the number of every record in it. A year
/// unpacked is close to a gigabyte, so the records are taken one at a time.
fn nvd_feed(feed: impl Read) -> Result<(Vec<Row>, Vec<String>)> {
    use serde::de::{DeserializeSeed, Deserializer, IgnoredAny, MapAccess, SeqAccess, Visitor};
    struct Records<'a>(&'a mut dyn FnMut(Value));
    impl<'de> DeserializeSeed<'de> for Records<'_> {
        type Value = ();
        fn deserialize<D: Deserializer<'de>>(self, d: D) -> std::result::Result<(), D::Error> { d.deserialize_seq(self) }
    }
    impl<'de> Visitor<'de> for Records<'_> {
        type Value = ();
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str("a list of records") }
        fn visit_seq<A: SeqAccess<'de>>(self, mut l: A) -> std::result::Result<(), A::Error> {
            while let Some(v) = l.next_element::<Value>()? { (self.0)(v) }
            Ok(())
        }
    }
    struct Feed<'a>(&'a mut dyn FnMut(Value));
    impl<'de> Visitor<'de> for Feed<'_> {
        type Value = ();
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str("a feed of the NVD") }
        fn visit_map<A: MapAccess<'de>>(self, mut m: A) -> std::result::Result<(), A::Error> {
            while let Some(k) = m.next_key::<String>()? {
                if k == "vulnerabilities" { m.next_value_seed(Records(&mut *self.0))? } else { m.next_value::<IgnoredAny>()?; }
            }
            Ok(())
        }
    }
    let known: std::collections::HashSet<&str> = PRODUCTS.iter().map(|p| p.1).filter(|p| !p.is_empty()).collect();
    let (mut out, mut all) = (Vec::new(), Vec::new());
    let mut take = |v: Value| {
        let c = &v["cve"];
        if let Some(id) = c["id"].as_str() { all.push(id.to_string()) }
        if c["vulnStatus"] == "Rejected" { return }
        let mut products: Vec<String> = c["configurations"].as_array().into_iter().flatten().flat_map(|s| s["nodes"].as_array().into_iter().flatten()).flat_map(|n| n["cpeMatch"].as_array().into_iter().flatten()).filter(|m| m["vulnerable"] == true).filter_map(|m| { let f = fields(m["criteria"].as_str()?); Some(format!("{}:{}", f.get(3)?, f.get(4)?)) }).filter(|p| known.contains(p.as_str())).collect();
        products.sort();
        products.dedup();
        if products.is_empty() { return }
        let id = c["id"].as_str().unwrap_or("").to_string();
        let mut kept = brief(c, true);
        kept["published"] = c["published"].clone();
        kept["modified"] = c["lastModified"].clone();
        kept["configurations"] = c["configurations"].clone();
        let text = kept.to_string();
        out.extend(products.into_iter().map(|p| (id.clone(), p, text.clone())));
    };
    let mut d = serde_json::Deserializer::from_reader(std::io::BufReader::with_capacity(1 << 16, feed));
    d.deserialize_map(Feed(&mut take)).map_err(|e| Error::new("data", e))?;
    Ok((out, all))
}
pub fn remove_set(store: &Store, ecosystem: &str) -> Result<()> {
    store.db.execute("DELETE FROM osv WHERE ecosystem=?1", [ecosystem])?;
    store.db.execute("DELETE FROM osv_sets WHERE ecosystem=?1", [ecosystem])?;
    Ok(())
}
pub fn sets(store: &Store) -> Result<Vec<Value>> {
    let mut q = store.db.prepare("SELECT ecosystem, at, entries FROM osv_sets ORDER BY ecosystem")?;
    let rows = q.query_map([], |r| Ok(json!({ "ecosystem": r.get::<_, String>(0)?, "at": r.get::<_, i64>(1)?, "entries": r.get::<_, i64>(2)? })))?.collect::<rusqlite::Result<_>>()?;
    Ok(rows)
}

// ── programs and services (NVD) ──

/// Names as programs call themselves → vendor and product in the CPE dictionary. The first match counts.
const PRODUCTS: &[(&str, &str)] = &[
    ("google chrome", "google:chrome"), ("mozilla firefox", "mozilla:firefox"), ("mozilla thunderbird", "mozilla:thunderbird"), ("microsoft edge webview", ""), ("microsoft edge", "microsoft:edge_chromium"), ("7-zip", "7-zip:7-zip"),
    ("winrar", "rarlab:winrar"), ("node.js", "nodejs:node.js"), ("git version", "git-scm:git"), ("git for windows", "git-scm:git"), ("vlc media player", "videolan:vlc_media_player"), ("notepad++", "notepad-plus-plus:notepad\\+\\+"),
    ("putty", "putty:putty"), ("winscp", "winscp:winscp"), ("filezilla server", "filezilla-project:filezilla_server"), ("filezilla", "filezilla-project:filezilla_client"), ("wireshark", "wireshark:wireshark"), ("oracle virtualbox", "oracle:vm_virtualbox"), ("oracle vm virtualbox", "oracle:vm_virtualbox"),
    ("docker desktop", "docker:desktop"), ("keepassxc", "keepassxc:keepassxc"), ("keepass", "keepass:keepass"), ("libreoffice", "libreoffice:libreoffice"), ("gimp", "gimp:gimp"), ("inkscape", "inkscape:inkscape"), ("audacity", "audacityteam:audacity"),
    ("teamviewer", "teamviewer:teamviewer"), ("anydesk", "anydesk:anydesk"), ("openvpn", "openvpn:openvpn"), ("curl", "haxx:curl"), ("openssl", "openssl:openssl"), ("postgresql", "postgresql:postgresql"), ("mysql server", "oracle:mysql"), ("mariadb", "mariadb:mariadb"),
    ("mongodb", "mongodb:mongodb"), ("redis", "redis:redis"), ("microsoft visual studio code", "microsoft:visual_studio_code"), ("visual studio code", "microsoft:visual_studio_code"), ("python 3", "python:python"), ("python 2", "python:python"), ("zoom workplace", "zoom:workplace_desktop"),
    ("adobe acrobat", "adobe:acrobat_dc"), ("foxit pdf reader", "foxit:pdf_reader"), ("irfanview", "irfanview:irfanview"), ("signal", "signal:signal-desktop"), ("tortoisegit", "tortoisegit:tortoisegit"), ("ghostscript", "artifex:ghostscript"), ("imagemagick", "imagemagick:imagemagick"),
    ("openssh", "openbsd:openssh"), ("dropbear", "dropbear_ssh_project:dropbear_ssh"), ("nginx", "f5:nginx"), ("apache tomcat", "apache:tomcat"), ("apache-coyote", ""), ("apache", "apache:http_server"), ("lighttpd", "lighttpd:lighttpd"), ("vsftpd", "vsftpd_project:vsftpd"), ("proftpd", "proftpd:proftpd"),
    ("exim", "exim:exim"), ("mysql", "oracle:mysql"), ("elasticsearch", "elastic:elasticsearch"), ("php", "php:php"), ("jetty", "eclipse:jetty"), ("haproxy", "haproxy:haproxy"), ("wordpress", "wordpress:wordpress"), ("drupal", "drupal:drupal"), ("joomla", "joomla:joomla\\!"), ("grafana", "grafana:grafana"), ("jenkins", "jenkins:jenkins"),
    // Databases and servers.
    ("microsoft sql server 2025", "microsoft:sql_server_2025"), ("microsoft sql server 2022", "microsoft:sql_server_2022"), ("microsoft sql server 2019", "microsoft:sql_server_2019"), ("microsoft sql server 2017", "microsoft:sql_server_2017"), ("microsoft sql server 2016", "microsoft:sql_server_2016"),
    ("oracle database", "oracle:database_server"), ("valkey", "lfprojects:valkey"), ("memcached", "memcached:memcached"), ("couchdb", "apache:couchdb"), ("cassandra", "apache:cassandra"), ("influxdb", "influxdata:influxdb"), ("clickhouse", "clickhouse:clickhouse"), ("neo4j", "neo4j:neo4j"), ("minio", "minio:minio"), ("etcd", "etcd:etcd"),
    ("isc bind", "isc:bind"), ("bind", "isc:bind"), ("samba", "samba:samba"), ("dovecot", "dovecot:dovecot"), ("postfix", "postfix:postfix"), ("sendmail", "sendmail:sendmail"), ("squid", "squid-cache:squid"), ("varnish", "varnish-software:varnish_cache"), ("openresty", "openresty:openresty"), ("traefik", "traefik:traefik"), ("caddy", "caddyserver:caddy"), ("envoy", "envoyproxy:envoy"),
    ("zookeeper", "apache:zookeeper"), ("kafka", "apache:kafka"), ("apache kafka", "apache:kafka"), ("activemq", "apache:activemq"), ("apache activemq", "apache:activemq"), ("rabbitmq", "vmware:rabbitmq"), ("mosquitto", "eclipse:mosquitto"), ("nats", "linuxfoundation:nats-server"), ("solr", "apache:solr"), ("apache solr", "apache:solr"), ("kibana", "elastic:kibana"), ("logstash", "elastic:logstash"),
    ("consul", "hashicorp:consul"), ("vault", "hashicorp:vault"), ("keycloak", "redhat:keycloak"), ("gitlab", "gitlab:gitlab"), ("gitea", "gitea:gitea"), ("sonarqube", "sonarsource:sonarqube"), ("nexus repository", "sonatype:nexus_repository_manager"), ("prometheus", "prometheus:prometheus"), ("zabbix", "zabbix:zabbix"), ("splunk", "splunk:splunk"),
    ("weblogic", "oracle:weblogic_server"), ("websphere", "ibm:websphere_application_server"), ("wildfly", "redhat:wildfly"), ("undertow", "redhat:undertow"), ("glassfish", "oracle:glassfish_server"), ("payara", "payara:payara"), ("resin", "caucho:resin"), ("litespeed", "litespeedtech:litespeed_web_server"), ("microsoft-iis", "microsoft:internet_information_services"),
    ("openldap", "openldap:openldap"), ("pure-ftpd", "pureftpd:pure-ftpd"), ("wing ftp server", "wftpserver:wing_ftp_server"), ("crushftp", "crushftp:crushftp"), ("serv-u", "solarwinds:serv-u"), ("cups", "openprinting:cups"), ("dnsmasq", "thekelleys:dnsmasq"), ("unbound", "nlnetlabs:unbound"), ("powerdns", "powerdns:powerdns"), ("ntp", "ntp:ntp"), ("asterisk", "digium:asterisk"), ("phpmyadmin", "phpmyadmin:phpmyadmin"), ("pgadmin 4", "pgadmin:pgadmin_4"), ("mediawiki", "mediawiki:mediawiki"), ("moodle", "moodle:moodle"), ("nextcloud", "nextcloud:nextcloud"), ("owncloud", "owncloud:owncloud"), ("jupyterlab", "jupyter:jupyterlab"), ("libssh", "libssh:libssh"),
    // Languages and tools of developers.
    ("go programming language", "golang:go"), ("ruby", "ruby-lang:ruby"), ("deno", "deno:deno"), ("perl", "perl:perl"), ("strawberry perl", "perl:perl"), ("erlang", "erlang:erlang\\/otp"), ("powershell 7", "microsoft:powershell"), ("vim", "vim:vim"), ("neovim", "neovim:neovim"), ("emacs", "gnu:emacs"), ("gnu emacs", "gnu:emacs"), ("ollama", "ollama:ollama"), ("nmap", "nmap:nmap"), ("vagrant", "hashicorp:vagrant"), ("terraform", "hashicorp:terraform"), ("helm", "helm:helm"),
    ("intellij idea", "jetbrains:intellij_idea"), ("pycharm", "jetbrains:pycharm"), ("webstorm", "jetbrains:webstorm"), ("goland", "jetbrains:goland"), ("clion", "jetbrains:clion"), ("jetbrains rider", "jetbrains:rider"), ("phpstorm", "jetbrains:phpstorm"), ("postman", "postman:postman"), ("dbeaver", "dbeaver:dbeaver"), ("mobaxterm", "mobatek:mobaxterm"), ("xshell", "netsarang:xshell"), ("securecrt", "van_dyke_technologies:securecrt"),
    // Remote access and networks.
    ("vmware workstation", "vmware:workstation"), ("vmware player", "vmware:workstation_player"), ("ultravnc", "uvnc:ultravnc"), ("tightvnc", "tightvnc:tightvnc"), ("tigervnc", "tigervnc:tigervnc"), ("rustdesk", "rustdesk:rustdesk"), ("forticlient", "fortinet:forticlient"), ("cisco anyconnect", "cisco:anyconnect_secure_mobility_client"), ("globalprotect", "paloaltonetworks:globalprotect"), ("citrix workspace", "citrix:workspace"), ("wireguard", "wireguard:wireguard"),
    // Everyday programs.
    ("opera", "opera:opera_browser"), ("brave", "brave:brave"), ("telegram desktop", "telegram:telegram_desktop"), ("whatsapp", "whatsapp:whatsapp"), ("dropbox", "dropbox:dropbox"), ("evernote", "evernote:evernote"), ("microsoft teams", "microsoft:teams"), ("itunes", "apple:itunes"), ("icloud", "apple:icloud"), ("qbittorrent", "qbittorrent:qbittorrent"), ("jellyfin", "jellyfin:jellyfin"), ("syncthing", "syncthing:syncthing"), ("1password", "1password:1password"), ("bitwarden", "bitwarden:bitwarden"),
    ("adobe photoshop", "adobe:photoshop"), ("adobe illustrator", "adobe:illustrator"), ("adobe premiere pro", "adobe:premiere_pro"), ("adobe after effects", "adobe:after_effects"), ("blender", "blender:blender"), ("openoffice", "apache:openoffice"), ("calibre", "calibre-ebook:calibre"), ("sumatrapdf", "sumatrapdfreader:sumatrapdf"), ("pdf-xchange editor", "pdf-xchange:pdf-xchange_editor"), ("nitro pro", "gonitro:nitro_pro"), ("xnview", "xnview:xnview"), ("ffmpeg", "ffmpeg:ffmpeg"), ("graphicsmagick", "graphicsmagick:graphicsmagick"),
    ("winzip", "winzip:winzip"), ("peazip", "giorgio_tani:peazip"), ("bandizip", "bandisoft:bandizip"), ("honeyview", "bandisoft:honeyview"), ("alzip", "estsoft:alzip"), ("알집", "estsoft:alzip"), ("gom player", "gomlab:gom_player"), ("곰플레이어", "gomlab:gom_player"), ("potplayer", "daum:potplayer"), ("ccleaner", "piriform:ccleaner"), ("everything", "voidtools:everything"), ("rufus", "akeo:rufus"), ("malwarebytes", "malwarebytes:malwarebytes"),
];
pub fn product(name: &str) -> Option<&'static str> {
    let n = name.to_lowercase();
    PRODUCTS.iter().find(|p| n == p.0 || n.strip_prefix(p.0).is_some_and(|r| !r.starts_with(|c: char| c.is_alphabetic()) || p.0.ends_with(char::is_numeric))).map(|p| p.1).filter(|p| !p.is_empty())
}

/// The version a program really has. Some installers write another number than the program's own
/// ("Python 3.12.6 (64-bit)" as 3.12.6150.0); then the one in the name counts.
pub fn number(name: &str, version: &str) -> String {
    let version: String = version.trim().chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '.').collect();
    let named = name.split([' ', '(', ')', ',']).find(|w| w.contains('.') && w.starts_with(|c: char| c.is_ascii_digit()) && w.chars().all(|c| c.is_ascii_digit() || c == '.'));
    let start = |v: &str| v.split('.').take(2).map(String::from).collect::<Vec<_>>();
    match named {
        Some(n) if start(n) == start(&version) && (n.split('.').count() > 2 || version::general(n, &version).is_eq()) => n.into(),
        _ => version,
    }
}

/// What a program is, for reading the "affected" part of a record.
struct Installed<'a> {
    /// vendor:product
    cpe: &'a str,
    number: &'a str,
    update: &'a str,
    /// windows, macos, linux; empty: a service somewhere else, whose system is not known.
    system: &'a str,
    /// The long-term edition; None: the name does not tell.
    esr: Option<bool>,
}
impl Installed<'_> {
    fn runs_on(&self, system: &str) -> bool {
        let (windows, mac) = (system.starts_with("windows"), system.starts_with("mac"));
        if ["iphone_os", "ipados", "android"].contains(&system) { return false }
        match self.system { "windows" => windows, "macos" => mac, "linux" => !windows && !mac, _ => true }
    }
    /// Whether one line of a record means this program; Some(false): it means every version there
    /// ever was, which old records say and nobody has looked at since.
    fn is_meant(&self, line: &Value) -> Option<bool> {
        let c = fields(line["criteria"].as_str()?);
        if c.len() < 13 || line["vulnerable"] == false || format!("{}:{}", c[3], c[4]) != self.cpe { return None }
        if (c[9] == "esr" && self.esr == Some(false)) || (c[9] == "-" && self.esr == Some(true)) { return None }
        let made_for = c[10].as_str();
        if (["linux", "iphone_os", "ipados", "android"].contains(&made_for) || made_for.starts_with("windows") || made_for.starts_with("mac")) && !self.runs_on(made_for) { return None }
        let against = |k: &str| line[k].as_str().map(|v| version::general(self.number, v));
        let limits = [against("versionStartIncluding").map(|o| o.is_ge()), against("versionStartExcluding").map(|o| o.is_gt()), against("versionEndIncluding").map(|o| o.is_le()), against("versionEndExcluding").map(|o| o.is_lt())];
        match c[5].as_str() {
            "*" if limits.iter().all(Option::is_none) => Some(false),
            "*" => limits.iter().all(|l| *l != Some(false)).then_some(true),
            "-" => None,
            v => (version::general(self.number, v).is_eq() && (["*", "-"].contains(&c[6].as_str()) || c[6] == self.update)).then_some(true),
        }
    }
    /// The whole record: somewhere this program is meant, and what has to be there with it can be.
    fn is_affected(&self, record: &Value) -> Option<bool> {
        let lines = |node: &Value| node["cpeMatch"].as_array().cloned().unwrap_or_default();
        record["configurations"].as_array().into_iter().flatten().filter_map(|set| {
            let nodes = set["nodes"].as_array()?;
            let (at, sure) = nodes.iter().enumerate().filter_map(|(n, node)| Some((n, lines(node).iter().filter_map(|l| self.is_meant(l)).max()?))).max_by_key(|x| x.1)?;
            let possible = |node: &Value| lines(node).iter().any(|l| { let c = fields(l["criteria"].as_str().unwrap_or("")); c.len() > 4 && (c[2] != "o" || self.runs_on(&c[4])) });
            (set["operator"] != "AND" || nodes.iter().enumerate().all(|(n, node)| n == at || possible(node))).then_some(sure)
        }).max()
    }
}
/// The parts of a CPE name; a colon may be escaped.
fn fields(cpe: &str) -> Vec<String> {
    let (mut out, mut escaped) = (vec![String::new()], false);
    for c in cpe.chars() {
        if c == ':' && !escaped { out.push(String::new()) } else { out.last_mut().expect("never empty").push(c) }
        escaped = c == '\\' && !escaped;
    }
    out
}

/// A program or service with its version, as the NVD would name it.
pub(crate) struct Program { pub cpe: &'static str, version: String, number: String, update: String, system: &'static str, esr: Option<bool> }
impl Program {
    /// None: not a product known here, or no version to compare.
    pub(crate) fn of(name: &str, version: &str, host: bool) -> Option<Program> {
        let version = number(name, version);
        let cpe = product(name).filter(|_| version.starts_with(|c: char| c.is_ascii_digit()) && version.contains('.'))?;
        // OpenSSH's "9.6p1" is version 9.6 with update p1 there.
        let (number, update) = match version.split_once('p') { Some((v, p)) if cpe.ends_with("openssh") => (v.to_string(), format!("p{p}")), _ => (version.clone(), "*".into()) };
        let system = if host { std::env::consts::OS } else { "" };
        let esr = if name.to_lowercase().split(' ').any(|w| w == "esr") { Some(true) } else { (cpe == "mozilla:firefox").then_some(false) };
        Some(Program { cpe, version, number, update, system, esr })
    }
    /// Whether a record means this program: None no, Some(false) only in the words of old records.
    pub(crate) fn judge(&self, record: &Value) -> Option<bool> {
        // Old records mean "every version" and were never closed: only recent ones are news.
        let recent = (chrono::Utc::now() - chrono::Duration::days(730)).format("%Y-%m-%d").to_string();
        let i = Installed { cpe: self.cpe, number: &self.number, update: &self.update, system: self.system, esr: self.esr };
        i.is_affected(record).filter(|sure| *sure || record["published"].as_str().is_some_and(|p| p >= recent.as_str()))
    }
}

/// Vulnerabilities of a program or service by its version.
pub fn software(job: &Job, name: &str, version: &str, location: &str, rule: &str) -> Result<Vec<Finding>> {
    let Some(program) = Program::of(name, version, job.target.kind == "host") else { return Ok(vec![]) };
    let Program { cpe, version, number, update, system, esr } = &program;
    if job.lookup == "off" {
        return Ok(vec![]);
    }
    let key = format!("nvd/2/{cpe}:{number}:{update}:{system}:{}", *esr == Some(true));
    let cached = job.engine.store().cached(&key, if job.lookup == "offline" { 3650 } else { 3 });
    let judge = |c: &Value| program.judge(c);
    let kept = if job.lookup == "offline" { nvd_kept(&job.engine.store(), cpe)? } else { None };
    let list: Vec<Value> = match cached {
        _ if kept.is_some() => kept.into_iter().flatten().filter_map(|mut c| { c["sure"] = json!(judge(&c)?); Some(c) }).collect(),
        Some(t) => serde_json::from_str(&t)?,
        None if job.lookup == "offline" => {
            job.note("not-offline", name);
            return Ok(vec![]);
        }
        None => {
            let key_text = job.engine.vault.get(&job.engine.store(), "nvd").ok().flatten().unwrap_or_default();
            let headers: Vec<(&str, &str)> = if key_text.is_empty() { vec![] } else { vec![("apiKey", key_text.as_str())] };
            let mut list: Vec<Value> = Vec::new();
            let mut from = 0;
            loop {
                job.nvd_turn(!key_text.is_empty())?;
                let url = format!("https://services.nvd.nist.gov/rest/json/cves/2.0?noRejected&isVulnerable&resultsPerPage=2000&startIndex={from}&cpeName={}", encode(&format!("cpe:2.3:a:{cpe}:{number}:{update}:*:*:*:*:*:*")));
                let a = service_json(&url, &headers, None, 90)?;
                let page = a["vulnerabilities"].as_array().map(Vec::as_slice).unwrap_or_default();
                list.extend(page.iter().map(|v| &v["cve"]).filter_map(|c| Some(brief(c, judge(c)?))));
                from += page.len() as u64;
                if page.is_empty() || from >= a["totalResults"].as_u64().unwrap_or(0) { break }
            }
            job.engine.store().cache(&key, &Value::from(list.clone()).to_string())?;
            list
        }
    };
    // "7-Zip 26.00 (x64)" is shown with its version once.
    let shown = name.split(version.as_str()).next().unwrap_or(name).trim().trim_end_matches(" release").trim_end_matches(" version").trim_end_matches([' ', '(', '-']);
    let shown = if shown.is_empty() { name } else { shown };
    Ok(list.iter().map(|c| {
        let id = c["id"].as_str().unwrap_or("?");
        let score = c["score"].as_f64();
        let mut f = Finding::new(rule, score.map(Severity::from_score).unwrap_or(Severity::Medium), location).confidence(if c["sure"] == false { Confidence::Low } else { Confidence::Medium }).param("name", shown).param("version", version).param("id", id).param("key", id);
        f.title = id.into();
        f.score = score;
        f.detail = c["text"].as_str().unwrap_or("").into();
        f.cwe = c["cwe"].as_str().filter(|c| c.starts_with("CWE-")).unwrap_or("CWE-1395").into();
        f.ids = vec![id.into()];
        f.refs = std::iter::once(format!("https://nvd.nist.gov/vuln/detail/{id}")).chain(c["refs"].as_array().into_iter().flatten().filter_map(|r| r.as_str().map(String::from))).collect();
        f.source = "NVD".into();
        f
    }).collect())
}
/// The downloaded records about one product; None: nothing was downloaded.
pub(crate) fn nvd_kept(store: &Store, cpe: &str) -> Result<Option<Vec<Value>>> {
    if store.db.query_row("SELECT 1 FROM osv_sets WHERE ecosystem=?1", [NVD], |_| Ok(())).optional()?.is_none() { return Ok(None) }
    let mut q = store.db.prepare_cached("SELECT data FROM osv WHERE ecosystem=?1 AND package=?2")?;
    let l = q.query_map(params![NVD, cpe], |r| r.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(Some(l.iter().filter_map(|t| serde_json::from_str(t).ok()).collect()))
}
/// What is kept of an NVD record.
fn brief(c: &Value, sure: bool) -> Value {
    let score = ["cvssMetricV31", "cvssMetricV30", "cvssMetricV40", "cvssMetricV2"].iter().find_map(|k| c["metrics"][k][0]["cvssData"]["baseScore"].as_f64());
    let text = c["descriptions"].as_array().into_iter().flatten().find(|d| d["lang"] == "en").and_then(|d| d["value"].as_str()).unwrap_or("");
    json!({ "id": c["id"], "sure": sure, "score": score, "text": clip(text, 1500), "cwe": c["weaknesses"][0]["description"][0]["value"], "refs": c["references"].as_array().into_iter().flatten().filter_map(|r| r["url"].as_str()).take(6).collect::<Vec<_>>() })
}
pub fn encode(text: &str) -> String {
    text.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

// ── how pressing it is ──

/// Marks findings that are being exploited and adds the EPSS estimate.
pub fn enrich(job: &Job, list: &mut [Finding]) -> Result<()> {
    if !list.iter().any(|f| f.ids.iter().any(|i| i.starts_with("CVE-"))) {
        return Ok(());
    }
    if job.lookup == "online" {
        if let Err(e) = refresh_kev(&job.engine) {
            job.note("kev", e);
        }
        let mut ask: Vec<String> = list.iter().flat_map(|f| f.ids.iter()).filter(|i| i.starts_with("CVE-")).cloned().collect();
        ask.sort();
        ask.dedup();
        {
            let s = job.engine.store();
            let mut q = s.db.prepare("SELECT 1 FROM epss WHERE cve=?1 AND at>?2")?;
            ask.retain(|c| !q.exists(params![c, now() - 3 * 86_400_000]).unwrap_or(false));
        }
        for part in ask.chunks(80) {
            job.check()?;
            let Ok(a) = service_json(&at(&format!("https://api.first.org/data/v1/epss?limit=100&cve={}", part.join(","))), &[], None, 30) else { break };
            let s = job.engine.store();
            for d in a["data"].as_array().into_iter().flatten() {
                if let (Some(c), Some(n)) = (d["cve"].as_str(), d["epss"].as_str().and_then(|e| e.parse::<f64>().ok())) {
                    s.db.execute("INSERT OR REPLACE INTO epss VALUES(?1,?2,?3)", params![c, n, now()])?;
                }
            }
        }
    }
    let s = job.engine.store();
    for f in list {
        for id in f.ids.iter().filter(|i| i.starts_with("CVE-")) {
            f.kev |= s.db.query_row("SELECT 1 FROM kev WHERE cve=?1", [id], |_| Ok(())).optional()?.is_some();
            let e: Option<f64> = s.db.query_row("SELECT score FROM epss WHERE cve=?1", [id], |r| r.get(0)).optional()?;
            if e > f.epss { f.epss = e }
        }
        // Being exploited now weighs more than the number on paper.
        if f.kev && f.severity < Severity::High {
            f.severity = Severity::High;
        }
    }
    Ok(())
}
pub fn refresh_kev(engine: &crate::engine::Engine) -> Result<()> {
    if engine.store().cached("kev", 1).is_none() { kev_news(engine)?; }
    Ok(())
}
/// Takes the list of what is being exploited; what was not on it before (none when there was no list).
pub(crate) fn kev_news(engine: &crate::engine::Engine) -> Result<Vec<String>> {
    let a = service_json(&at("https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json"), &[], None, 60)?;
    let mut s = engine.store();
    let had: bool = s.db.query_row("SELECT EXISTS(SELECT 1 FROM kev)", [], |r| r.get(0))?;
    let mut news = Vec::new();
    let t = s.db.transaction()?;
    for v in a["vulnerabilities"].as_array().into_iter().flatten() {
        if let Some(c) = v["cveID"].as_str() {
            if t.execute("INSERT OR IGNORE INTO kev VALUES(?1)", [c])? > 0 && had { news.push(c.to_string()) }
        }
    }
    t.commit()?;
    s.cache("kev", "1")?;
    Ok(news)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn programs_are_told_apart() {
        for (n, want) in [("Mozilla Firefox (x64 ko)", Some("mozilla:firefox")), ("7-Zip 24.09 (x64)", Some("7-zip:7-zip")), ("Python 3.12.1 (64-bit)", Some("python:python")), ("OpenSSH", Some("openbsd:openssh")), ("Apache Tomcat", Some("apache:tomcat")), ("Apache", Some("apache:http_server")), ("Microsoft Edge WebView2 Runtime", None), ("Signalling Tool", None), ("My Program", None)] {
            assert_eq!(product(n), want, "{n}");
        }
    }

    #[test]
    fn the_real_version_is_found() {
        for (n, v, want) in [("Python 3.12.6 (64-bit)", "3.12.6150.0", "3.12.6"), ("PuTTY release 0.82 (64-bit)", "0.82.0.0", "0.82"), ("MariaDB 10.6 (x64)", "10.6.12.0", "10.6.12.0"), ("7-Zip 26.00 (x64)", "26.00", "26.00"), ("Mozilla Firefox (x64 ko)", "146.0.1", "146.0.1"), ("OpenSSH", "9.6p1", "9.6p1"), ("Program 1.2.3", "7.8.9", "7.8.9")] {
            assert_eq!(number(n, v), want, "{n}");
        }
    }

    #[test]
    fn only_records_that_mean_this_version_count() {
        let line = |criteria: &str, more: Value| { let mut l = json!({ "vulnerable": true, "criteria": criteria }); for (k, v) in more.as_object().into_iter().flatten() { l[k] = v.clone() } l };
        let record = |lines: Vec<Value>| json!({ "configurations": [{ "nodes": [{ "operator": "OR", "cpeMatch": lines }] }] });
        let zip = Installed { cpe: "7-zip:7-zip", number: "26.00", update: "*", system: "windows", esr: None };
        let all = "cpe:2.3:a:7-zip:7-zip:*:*:*:*:*:*:*:*";
        for (l, want) in [
            (line(all, json!({ "versionStartIncluding": "9.34", "versionEndExcluding": "26.01" })), Some(true)),
            (line(all, json!({ "versionEndExcluding": "26.00" })), None),
            (line(all, json!({ "versionEndIncluding": "4.42" })), None),
            (line(all, json!({})), Some(false)),
            (line("cpe:2.3:a:7-zip:7-zip:-:*:*:*:*:*:*:*", json!({})), None),
            (line("cpe:2.3:a:7-zip:7-zip:26.0:*:*:*:*:*:*:*", json!({})), Some(true)),
            (line("cpe:2.3:a:7-zip:7-zip:26.00:beta:*:*:*:*:*:*", json!({})), None),
            (line("cpe:2.3:a:7-zip:7-zip:22.01:*:*:*:*:*:*:*", json!({})), None),
            (line("cpe:2.3:a:7-zip:7-zip:26.00:*:*:*:*:linux:*:*", json!({})), None),
            (line("cpe:2.3:a:7-zip:p7zip:26.00:*:*:*:*:*:*:*", json!({})), None),
        ] {
            assert_eq!(zip.is_affected(&record(vec![l.clone()])), want, "{l}");
        }
        let fox = |esr| Installed { cpe: "mozilla:firefox", number: "140.0.4", update: "*", system: "windows", esr: Some(esr) };
        let r = record(vec![line("cpe:2.3:a:mozilla:firefox:*:*:*:*:esr:*:*:*", json!({ "versionEndExcluding": "140.1.0" }))]);
        assert_eq!((fox(false).is_affected(&r), fox(true).is_affected(&r)), (None, Some(true)));
        // Only together with a system that is not this one.
        let with = |system: &str| json!({ "configurations": [{ "operator": "AND", "nodes": [{ "cpeMatch": [line("cpe:2.3:a:mozilla:firefox:*:*:*:*:*:*:*:*", json!({ "versionEndExcluding": "141.0" }))] }, { "cpeMatch": [{ "vulnerable": false, "criteria": format!("cpe:2.3:o:{system}:-:*:*:*:*:*:*:*") }] }] }] });
        assert_eq!((fox(false).is_affected(&with("google:android")), fox(false).is_affected(&with("microsoft:windows"))), (None, Some(true)));
        assert_eq!(fields(r"cpe:2.3:a:a\:b:notepad\+\+:1")[3..], [r"a\:b".to_string(), r"notepad\+\+".into(), "1".into()]);
    }

    #[test]
    fn a_yearly_feed_is_kept_for_known_products_only() {
        let cve = |id: &str, cpe: &str, status: &str| json!({ "cve": { "id": id, "published": "2024-01-01", "vulnStatus": status, "descriptions": [{ "lang": "en", "value": "x" }], "metrics": { "cvssMetricV31": [{ "cvssData": { "baseScore": 8.1 } }] }, "configurations": [{ "nodes": [{ "cpeMatch": [{ "vulnerable": true, "criteria": format!("cpe:2.3:a:{cpe}:*:*:*:*:*:*:*:*"), "versionEndExcluding": "7.2.6" }] }] }] } });
        let feed = json!({ "format": "NVD_CVE", "vulnerabilities": [cve("CVE-1", "redis:redis", "Analyzed"), cve("CVE-2", "nobody:nothing", "Analyzed"), cve("CVE-3", "redis:redis", "Rejected")], "version": "2.0" }).to_string();
        let l = nvd_feed(feed.as_bytes()).unwrap().0;
        assert_eq!(l.iter().map(|r| (r.0.as_str(), r.1.as_str())).collect::<Vec<_>>(), [("CVE-1", "redis:redis")]);
        let kept: Value = serde_json::from_str(&l[0].2).unwrap();
        let at = |number| Installed { cpe: "redis:redis", number, update: "*", system: "", esr: None }.is_affected(&kept);
        assert_eq!((at("7.2.5"), at("7.2.6"), kept["score"].as_f64()), (Some(true), None, Some(8.1)));
        assert!(nvd_feed(&b"{\"vulnerabilities\": 3}"[..]).is_err());
        assert_eq!((set_of("Alpine:v3.20"), set_of("Debian:12"), set_of("npm")), ("Alpine", "Debian:12", "npm"));
        assert!(part_of(&json!("Alpine:v3.20"), "Alpine") && !part_of(&json!("Alpine2"), "Alpine"));
    }
    #[test]
    #[ignore = "needs the yearly feeds: SECCHECK_NVD=folder"]
    fn every_product_is_known_to_the_nvd() {
        let mut have = std::collections::HashSet::new();
        for f in std::fs::read_dir(std::env::var("SECCHECK_NVD").unwrap()).unwrap().flatten() {
            have.extend(nvd_feed(flate2::read::GzDecoder::new(std::fs::File::open(f.path()).unwrap())).unwrap().0.into_iter().map(|r| r.1));
        }
        let missing: Vec<_> = PRODUCTS.iter().filter(|p| !p.1.is_empty() && !have.contains(p.1)).collect();
        assert!(missing.is_empty(), "{missing:?}");
    }

    #[test]
    fn an_entry_becomes_a_finding() {
        let e = json!({ "id": "GHSA-x", "aliases": ["CVE-2021-23337"], "summary": "Command Injection in lodash", "database_specific": { "severity": "HIGH", "cwe_ids": ["CWE-77"] }, "severity": [{ "type": "CVSS_V3", "score": "CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H" }], "affected": [{ "package": { "name": "lodash", "ecosystem": "npm" }, "ranges": [{ "type": "SEMVER", "events": [{ "introduced": "0" }, { "fixed": "4.17.21" }] }] }] });
        let p = Package { ecosystem: "npm".into(), name: "lodash".into(), version: "4.17.20".into(), file: "package-lock.json".into() };
        let f = osv_finding(&e, &p, "vuln.package");
        assert_eq!((f.severity, f.score, f.ids[0].as_str(), f.params["fixed"].as_str(), f.cwe.as_str()), (Severity::High, Some(7.2), "CVE-2021-23337", "4.17.21", "CWE-77"));
        // The same thing from a second database does not count twice.
        let mut again = f.clone();
        again.ids = vec!["CVE-2021-23337".into(), "OTHER-1".into()];
        assert_eq!(collapse(vec![f, again]).len(), 1);
    }
}
