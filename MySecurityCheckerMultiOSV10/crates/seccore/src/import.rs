//! Results of other tools and of people (a penetration test, an audit): a SARIF file or a table (CSV)
//! becomes a result of a target, to be judged, compared and reported like our own.
use crate::engine::Engine;
use crate::error::{err, Error, Result};
use crate::model::{Confidence, Finding, Severity};
use crate::util::clip;
use serde_json::{json, Value};
use std::path::Path;

const LARGEST: u64 = 64 << 20;
/// More than this is no list for people.
const MOST: usize = 20_000;

fn words(v: &Value) -> &str {
    v["text"].as_str().or(v["markdown"].as_str()).unwrap_or("")
}
fn cwe(text: &str) -> String {
    let t = text.to_uppercase();
    t.match_indices("CWE").find_map(|(i, _)| t[i + 3..].trim_start_matches(['-', ':', '_', ' ', '/']).chars().take_while(char::is_ascii_digit).collect::<String>().parse::<u32>().ok()).map(|n| format!("CWE-{n}")).unwrap_or_default()
}
fn cves(text: &str) -> Vec<String> {
    let mut l: Vec<String> = text.to_uppercase().split(|c: char| !c.is_ascii_alphanumeric() && c != '-').filter(|w| w.starts_with("CVE-") && w.len() > 11 && w[4..].chars().all(|c| c.is_ascii_digit() || c == '-')).map(String::from).collect();
    l.sort();
    l.dedup();
    l
}
fn finding(severity: Severity, title: &str, detail: &str, place: &str, by: &str) -> Finding {
    let mut f = Finding::of("import.finding", if place.is_empty() { "-" } else { place }).confidence(Confidence::Medium).param("tool", by).param("key", clip(title, 200));
    f.severity = severity;
    f.title = clip(title.trim(), 300);
    f.detail = clip(detail.trim(), 4000);
    f.source = by.into();
    f
}

pub fn sarif(v: &Value) -> Vec<Finding> {
    let mut out = vec![];
    for run in v["runs"].as_array().into_iter().flatten() {
        let driver = &run["tool"]["driver"];
        let by = driver["name"].as_str().unwrap_or("SARIF");
        let rules: Vec<&Value> = driver["rules"].as_array().into_iter().chain(run["tool"]["extensions"].as_array().into_iter().flatten().filter_map(|x| x["rules"].as_array())).flatten().collect();
        for r in run["results"].as_array().into_iter().flatten() {
            // Judged harmless there, or no problem at all.
            if r["suppressions"].as_array().is_some_and(|s| !s.is_empty()) || matches!(r["kind"].as_str(), Some("pass" | "notApplicable")) { continue }
            let id = r["ruleId"].as_str().or(r["rule"]["id"].as_str()).unwrap_or("");
            let none = Value::Null;
            let rule = rules.iter().find(|x| !id.is_empty() && x["id"] == id).copied().or_else(|| r["ruleIndex"].as_u64().and_then(|n| driver["rules"].get(n as usize))).unwrap_or(&none);
            let score = [&r["properties"]["security-severity"], &rule["properties"]["security-severity"]].into_iter().find_map(|s| s.as_f64().or_else(|| s.as_str()?.parse().ok()));
            let level = r["level"].as_str().or(rule["defaultConfiguration"]["level"].as_str()).unwrap_or("warning");
            let severity = score.map(Severity::from_score).unwrap_or(match level { "error" => Severity::High, "warning" => Severity::Medium, "note" => Severity::Low, _ => Severity::Info });
            let message = words(&r["message"]);
            let short = [words(&rule["shortDescription"]), rule["name"].as_str().unwrap_or(""), message, id].into_iter().find(|t| !t.is_empty()).unwrap_or("?");
            let at = &r["locations"][0];
            let file = at["physicalLocation"]["artifactLocation"]["uri"].as_str().or(at["logicalLocations"][0]["fullyQualifiedName"].as_str()).unwrap_or("");
            let line = at["physicalLocation"]["region"]["startLine"].as_u64();
            let detail = [if message == short { "" } else { message }, words(&rule["fullDescription"])].iter().filter(|t| !t.is_empty()).copied().collect::<Vec<_>>().join("\n\n");
            let mut f = finding(severity, short, &detail, &line.map_or(file.to_string(), |l| format!("{file}:{l}")), by);
            f.params.insert("key".into(), id.into());
            if !file.is_empty() { f.params.insert("file".into(), file.into()); }
            if let Some(l) = line { f.params.insert("line".into(), l.to_string()); }
            let help = words(&rule["help"]);
            if !help.is_empty() { f.params.insert("fix".into(), clip(help, 3000)); }
            f.evidence = clip(at["physicalLocation"]["region"]["snippet"]["text"].as_str().unwrap_or(""), 2000);
            f.score = score;
            let tags = format!("{} {} {}", rule["properties"]["tags"], rule["properties"]["cwe"], r["taxa"]);
            f.cwe = cwe(&tags);
            if f.cwe.is_empty() { f.cwe = cwe(id) }
            f.ids = cves(&format!("{id} {short}"));
            f.refs = rule["helpUri"].as_str().filter(|u| u.starts_with("https://") || u.starts_with("http://")).map(String::from).into_iter().collect();
            out.push(f);
            if out.len() >= MOST { return out }
        }
    }
    out
}

/// The cells of a CSV text, with "quoted, cells" and line breaks inside them.
fn cells(text: &str) -> Vec<Vec<String>> {
    let first = text.lines().next().unwrap_or("");
    let cut = [',', ';', '\t'].into_iter().max_by_key(|c| first.matches(*c).count()).unwrap_or(',');
    let (mut rows, mut row, mut cell, mut quoted) = (vec![], vec![], String::new(), false);
    let mut it = text.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '"' if quoted && it.peek() == Some(&'"') => { it.next(); cell.push('"') }
            '"' if quoted || cell.is_empty() => quoted = !quoted,
            c if c == cut && !quoted => row.push(std::mem::take(&mut cell)),
            '\r' if !quoted => {}
            '\n' if !quoted => { row.push(std::mem::take(&mut cell)); rows.push(std::mem::take(&mut row)) }
            c => cell.push(c),
        }
    }
    if !cell.is_empty() || !row.is_empty() { row.push(cell); rows.push(row) }
    rows.retain(|r| r.iter().any(|c| !c.trim().is_empty()));
    rows
}
fn grade(t: &str) -> Severity {
    let t = t.trim().to_lowercase();
    if let Some(s) = Severity::parse(&t) { return s }
    if let Ok(n) = t.parse::<f64>() { return Severity::from_score(n) }
    match t.as_str() { "심각" | "치명" | "매우 높음" | "긴급" => Severity::Critical, "상" | "높음" => Severity::High, "하" | "낮음" => Severity::Low, "정보" | "참고" | "note" => Severity::Info, _ => Severity::Medium }
}
/// None: no column names a finding.
pub fn table(text: &str) -> Option<Vec<Finding>> {
    let rows = cells(text.trim_start_matches('\u{feff}'));
    let head: Vec<String> = rows.first()?.iter().map(|c| c.trim().to_lowercase()).collect();
    let column = |names: &[&str]| names.iter().find_map(|n| head.iter().position(|h| h == n));
    let title = column(&["title", "name", "finding", "vulnerability", "issue", "제목", "이름", "취약점", "취약점명", "점검 항목", "항목", "발견 항목"])?;
    let severity = column(&["severity", "risk", "level", "cvss", "위험도", "심각도", "등급", "중요도"]);
    let place = column(&["location", "url", "host", "file", "path", "target", "asset", "위치", "대상", "주소", "경로"]);
    let detail = column(&["detail", "details", "description", "summary", "설명", "내용", "상세"]);
    let fix = column(&["fix", "remediation", "solution", "recommendation", "조치", "조치 방법", "대응 방안", "권고", "해결 방법"]);
    let proof = column(&["evidence", "proof", "근거", "증적"]);
    let (weakness, known) = (column(&["cwe"]), column(&["cve", "ids", "id"]));
    let by = column(&["tool", "source", "도구", "출처"]);
    Some(rows[1..].iter().take(MOST).filter_map(|r| {
        let at = |c: Option<usize>| c.and_then(|c| r.get(c)).map(|t| t.trim()).unwrap_or("");
        if at(Some(title)).is_empty() { return None }
        let mut f = finding(grade(at(severity)), at(Some(title)), at(detail), at(place), if at(by).is_empty() { "CSV" } else { at(by) });
        if !at(fix).is_empty() { f.params.insert("fix".into(), clip(at(fix), 3000)); }
        f.evidence = clip(at(proof), 2000);
        f.cwe = cwe(at(weakness));
        f.ids = cves(&format!("{} {}", at(known), at(Some(title))));
        Some(f)
    }).collect())
}

/// A file's text. Spreadsheet programs may save a Korean table in the system's old encoding.
fn decoded(b: Vec<u8>) -> String {
    String::from_utf8(b).unwrap_or_else(|e| encoding_rs::EUC_KR.decode(e.as_bytes()).0.into_owned())
}
pub fn read(text: &str) -> Result<Vec<Finding>> {
    if text.trim_start_matches('\u{feff}').trim_start().starts_with('{') {
        let v: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| Error::new("import-form", e))?;
        return if v["runs"].is_array() { Ok(sarif(&v)) } else { err("import-form", "") };
    }
    table(text).ok_or_else(|| Error::new("import-form", ""))
}

/// Adds the findings of a file (or of a text) as a finished result of the target; its number.
pub fn add(e: &Engine, target: i64, a: &Value) -> Result<i64> {
    let file = a["file"].as_str().unwrap_or("");
    let text = if file.is_empty() { a["text"].as_str().unwrap_or("").to_string() } else {
        if std::fs::metadata(file).map_err(|x| Error::new("no-file", format!("{file}: {x}")))?.len() > LARGEST { return err("too-big", file) }
        decoded(std::fs::read(file)?)
    };
    let list = read(&text)?;
    let name = if file.is_empty() { a["name"].as_str().unwrap_or("").to_string() } else { Path::new(file).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default() };
    let s = e.store();
    let t = s.target(target)?;
    let id = s.begin_scan(&t)?;
    let mut seen = std::collections::HashSet::new();
    s.db.execute_batch("BEGIN")?;
    let added = list.into_iter().try_for_each(|mut f| { f.mark(); if seen.insert((f.fingerprint.clone(), f.location.clone())) { s.add_finding(id, &f)?; } Ok::<_, Error>(()) });
    s.db.execute_batch(if added.is_ok() { "COMMIT" } else { "ROLLBACK" })?;
    if let Err(x) = added { s.delete_scan(id)?; return Err(x) }
    // Nothing was looked at by us: no requirement passes because of it.
    s.end_scan(id, "done", "", &[json!({ "code": "imported", "detail": name })], &[])?;
    drop(s);
    crate::resultdb::keep(e, id);
    for what in ["targets", "scans"] { e.bus.send(json!({ "type": "changed", "what": what })) }
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::call;

    #[test]
    fn tables_of_people() {
        let l = table("\u{feff}취약점명,위험도,위치,설명,대응 방안,CVE\n\"SQL 삽입, 로그인\",상,https://a.example/login,\"첫 줄\n둘째 \"\"줄\"\"\",바인딩 변수를 쓰세요,\n,하,x,,,\n서버 정보 노출,3.1,https://a.example/,,,CVE-2021-41773\n").unwrap();
        assert_eq!(l.len(), 2);
        assert_eq!((l[0].severity, l[0].title.as_str(), l[0].detail.as_str()), (Severity::High, "SQL 삽입, 로그인", "첫 줄\n둘째 \"줄\""));
        assert_eq!((l[0].params["fix"].as_str(), l[1].severity, l[1].ids.join("")), ("바인딩 변수를 쓰세요", Severity::Low, "CVE-2021-41773".into()));
        assert!(table("a,b\n1,2\n").is_none());
        assert_eq!(read("{\"x\":1}").unwrap_err().code, "import-form");
        assert_eq!((cwe("external/cwe/cwe-089").as_str(), cwe("none")), ("CWE-89", String::new()));
    }
    #[test]
    fn a_result_from_elsewhere_is_one_of_ours() {
        let dir = tempfile::tempdir().unwrap();
        let e = Engine::open(dir.path(), false, false).unwrap();
        let folder = dir.path().to_string_lossy().into_owned();
        let id = call(&e, "saveTarget", &json!({ "target": { "name": "App", "kind": "source", "address": folder } })).unwrap()["id"].as_i64().unwrap();
        let rules = json!([{ "id": "sql", "shortDescription": { "text": "SQL built from input" }, "help": { "text": "Bind the values." }, "helpUri": "https://a.example/sql", "properties": { "security-severity": "9.3", "tags": ["external/cwe/cwe-089"] } }]);
        let place = |f: &str, n: u32| json!([{ "physicalLocation": { "artifactLocation": { "uri": f }, "region": { "startLine": n } } }]);
        let text = json!({ "version": "2.1.0", "runs": [{ "tool": { "driver": { "name": "Tool", "rules": rules } }, "results": [
            { "ruleId": "sql", "message": { "text": "Here." }, "locations": place("a.py", 3) },
            { "ruleId": "sql", "message": { "text": "Fine." }, "locations": place("b.py", 3), "suppressions": [{ "kind": "inSource" }] },
            { "ruleId": "other", "level": "note", "message": { "text": "Small thing" } }] }] }).to_string();
        let scan = call(&e, "import", &json!({ "id": id, "text": text, "name": "a.sarif" })).unwrap()["scanId"].as_i64().unwrap();
        let v = call(&e, "scan", &json!({ "id": scan, "language": "en" })).unwrap();
        assert_eq!((v["scan"]["state"].as_str(), v["scan"]["targetId"].as_i64(), v["scan"]["notes"][0]["code"].as_str()), (Some("done"), Some(id), Some("imported")));
        let f = v["findings"].as_array().unwrap();
        assert_eq!(f.len(), 2);
        let sql = f.iter().find(|f| f["title"] == "SQL built from input").unwrap();
        assert_eq!((sql["severity"].as_str(), sql["cwe"].as_str(), sql["location"].as_str(), sql["fix"].as_str()), (Some("critical"), Some("CWE-89"), Some("a.py:3"), Some("Bind the values.")));
        // What we write ourselves can be read again.
        let ours = call(&e, "export", &json!({ "scan": scan, "format": "sarif", "language": "en" })).unwrap()["text"].as_str().unwrap().to_string();
        assert_eq!(read(&ours).unwrap().len(), 2);
        assert_eq!(call(&e, "import", &json!({ "id": id, "text": "nothing" })).unwrap_err().code, "import-form");
        assert_eq!(e.store().scans().unwrap().len(), 1);
    }
}
