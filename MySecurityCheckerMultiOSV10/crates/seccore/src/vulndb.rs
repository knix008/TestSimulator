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

pub const SETS: &[&str] = &["npm", "PyPI", "crates.io", "Go", "Maven", "NuGet", "Packagist", "RubyGems"];

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Package {
    pub ecosystem: String,
    pub name: String,
    pub version: String,
    /// The file or computer it was seen in.
    pub file: String,
}

fn severity_of(entry: &Value) -> (Severity, Option<f64>) {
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
        let mut missing: Vec<&str> = unique.keys().map(|k| k.0.as_str()).filter(|e| !have.iter().any(|h| h == e)).collect();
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
    let mut hits: Vec<(String, usize)> = Vec::new();
    for (n, part) in keys.chunks(500).enumerate() {
        job.check()?;
        job.step("lookup", n * 500, keys.len());
        let mut ask: Vec<(usize, Option<String>)> = part.iter().enumerate().map(|(i, _)| (n * 500 + i, None)).collect();
        // Long answers come in pages.
        while !ask.is_empty() {
            let queries: Vec<Value> = ask.iter().map(|(i, token)| { let k = &keys[*i]; let mut q = json!({ "package": { "ecosystem": k.0, "name": k.1 }, "version": k.2 }); if let Some(t) = token { q["page_token"] = json!(t); } q }).collect();
            let a = service_json("https://api.osv.dev/v1/querybatch", &[], Some(&json!({ "queries": queries })), 60)?;
            let mut more = Vec::new();
            for ((i, _), r) in ask.iter().zip(a["results"].as_array().into_iter().flatten()) {
                hits.extend(r["vulns"].as_array().into_iter().flatten().filter_map(|v| Some((v["id"].as_str()?.to_string(), *i))));
                if let Some(t) = r["next_page_token"].as_str() {
                    more.push((*i, Some(t.to_string())));
                }
            }
            ask = more;
        }
    }
    let mut ids: Vec<String> = hits.iter().map(|h| h.0.clone()).collect();
    ids.sort();
    ids.dedup();
    let entries = details(job, &ids)?;
    for (id, i) in &hits {
        if let Some(entry) = entries.get(id).filter(|e| e["withdrawn"].is_null()) {
            out.extend(unique[&keys[*i]].iter().map(|p| osv_finding(entry, p, rule)));
        }
    }
    Ok(collapse(out))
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
        service_json(&format!("https://api.osv.dev/v1/vulns/{id}"), &[], None, 30).ok().map(|v| (id, v))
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

fn offline(store: &Store, ecosystem: &str, name: &str, version: &str) -> Result<Vec<Value>> {
    let mut q = store.db.prepare_cached("SELECT data FROM osv WHERE ecosystem=?1 AND package=?2")?;
    let rows = q.query_map(params![ecosystem, plain(ecosystem, name)], |r| r.get::<_, String>(0))?;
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

/// Downloads everything OSV knows about one ecosystem.
pub fn download(engine: &crate::engine::Engine, ecosystem: &str) -> Result<i64> {
    if !SETS.contains(&ecosystem) {
        return Err(Error::new("data", ecosystem));
    }
    let url = format!("https://osv-vulnerabilities.storage.googleapis.com/{ecosystem}/all.zip");
    let (status, bytes) = service(&url, &[], None, 900, 2 << 30)?;
    if status != 200 {
        return Err(Error::new("server", format!("{url}: {status}")));
    }
    load_set(engine, ecosystem, bytes)
}
pub fn load_set(engine: &crate::engine::Engine, ecosystem: &str, bytes: Vec<u8>) -> Result<i64> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| Error::new("data", e))?;
    let mut store = engine.store();
    let t = store.db.transaction()?;
    t.execute("DELETE FROM osv WHERE ecosystem=?1", [ecosystem])?;
    let mut n = 0;
    for i in 0..zip.len() {
        let file = zip.by_index(i).map_err(|e| Error::new("data", e))?;
        let mut text = String::new();
        if file.take(16 << 20).read_to_string(&mut text).is_err() {
            continue;
        }
        let Ok(mut v) = serde_json::from_str::<Value>(&text) else { continue };
        if !v["withdrawn"].is_null() {
            continue;
        }
        let mut names: Vec<String> = v["affected"].as_array().into_iter().flatten().filter(|a| a["package"]["ecosystem"] == ecosystem).filter_map(|a| Some(plain(ecosystem, a["package"]["name"].as_str()?))).collect();
        names.sort();
        names.dedup();
        if let Some(d) = v["details"].as_str() {
            v["details"] = json!(clip(d, 3000));
        }
        let id = v["id"].as_str().unwrap_or("").to_string();
        let text = v.to_string();
        for name in names {
            t.execute("INSERT OR REPLACE INTO osv(id, ecosystem, package, data) VALUES(?1,?2,?3,?4)", params![id, ecosystem, name, text])?;
        }
        n += 1;
    }
    t.execute("INSERT OR REPLACE INTO osv_sets VALUES(?1,?2,?3)", params![ecosystem, now(), n])?;
    t.commit()?;
    Ok(n)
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
];
pub fn product(name: &str) -> Option<&'static str> {
    let n = name.to_lowercase();
    PRODUCTS.iter().find(|p| n == p.0 || n.strip_prefix(p.0).is_some_and(|r| !r.starts_with(|c: char| c.is_alphabetic()) || p.0.ends_with(char::is_numeric))).map(|p| p.1).filter(|p| !p.is_empty())
}

/// Vulnerabilities of a program or service by its version.
pub fn software(job: &Job, name: &str, version: &str, location: &str, rule: &str) -> Result<Vec<Finding>> {
    let version: String = version.trim().chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '.').collect();
    let Some(cpe) = product(name).filter(|_| version.starts_with(|c: char| c.is_ascii_digit()) && version.contains('.')) else { return Ok(vec![]) };
    if job.lookup == "off" {
        return Ok(vec![]);
    }
    // OpenSSH's "9.6p1" is version 9.6 with update p1 there.
    let (number, update) = match version.split_once('p') { Some((v, p)) if cpe.ends_with("openssh") => (v.to_string(), format!("p{p}")), _ => (version.clone(), "*".into()) };
    let key = format!("nvd/{cpe}:{number}:{update}");
    let cached = job.engine.store().cached(&key, if job.lookup == "offline" { 3650 } else { 3 });
    let list: Vec<Value> = match cached {
        Some(t) => serde_json::from_str(&t)?,
        None if job.lookup == "offline" => {
            job.note("not-offline", name);
            return Ok(vec![]);
        }
        None => {
            let key_text = job.engine.vault.get(&job.engine.store(), "nvd").ok().flatten().unwrap_or_default();
            job.nvd_turn(!key_text.is_empty())?;
            let url = format!("https://services.nvd.nist.gov/rest/json/cves/2.0?noRejected&resultsPerPage=500&virtualMatchString={}", encode(&format!("cpe:2.3:a:{cpe}:{number}:{update}")));
            let headers: Vec<(&str, &str)> = if key_text.is_empty() { vec![] } else { vec![("apiKey", key_text.as_str())] };
            let a = service_json(&url, &headers, None, 60)?;
            let list: Vec<Value> = a["vulnerabilities"].as_array().into_iter().flatten().map(|v| brief(&v["cve"])).collect();
            job.engine.store().cache(&key, &Value::from(list.clone()).to_string())?;
            list
        }
    };
    Ok(list.iter().map(|c| {
        let id = c["id"].as_str().unwrap_or("?");
        let score = c["score"].as_f64();
        let mut f = Finding::new(rule, score.map(Severity::from_score).unwrap_or(Severity::Medium), location).confidence(Confidence::Medium).param("name", name).param("version", &version).param("id", id).param("key", id);
        f.score = score;
        f.detail = c["text"].as_str().unwrap_or("").into();
        f.cwe = c["cwe"].as_str().filter(|c| c.starts_with("CWE-")).unwrap_or("CWE-1395").into();
        f.ids = vec![id.into()];
        f.refs = std::iter::once(format!("https://nvd.nist.gov/vuln/detail/{id}")).chain(c["refs"].as_array().into_iter().flatten().filter_map(|r| r.as_str().map(String::from))).collect();
        f.source = "NVD".into();
        f
    }).collect())
}
/// What is kept of an NVD record.
fn brief(c: &Value) -> Value {
    let score = ["cvssMetricV31", "cvssMetricV30", "cvssMetricV40", "cvssMetricV2"].iter().find_map(|k| c["metrics"][k][0]["cvssData"]["baseScore"].as_f64());
    let text = c["descriptions"].as_array().into_iter().flatten().find(|d| d["lang"] == "en").and_then(|d| d["value"].as_str()).unwrap_or("");
    json!({ "id": c["id"], "score": score, "text": clip(text, 1500), "cwe": c["weaknesses"][0]["description"][0]["value"], "refs": c["references"].as_array().into_iter().flatten().filter_map(|r| r["url"].as_str()).take(6).collect::<Vec<_>>() })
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
            let Ok(a) = service_json(&format!("https://api.first.org/data/v1/epss?limit=100&cve={}", part.join(",")), &[], None, 30) else { break };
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
    if engine.store().cached("kev", 1).is_some() {
        return Ok(());
    }
    let a = service_json("https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json", &[], None, 60)?;
    let mut s = engine.store();
    let t = s.db.transaction()?;
    for v in a["vulnerabilities"].as_array().into_iter().flatten() {
        if let Some(c) = v["cveID"].as_str() {
            t.execute("INSERT OR IGNORE INTO kev VALUES(?1)", [c])?;
        }
    }
    t.commit()?;
    s.cache("kev", "1")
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
