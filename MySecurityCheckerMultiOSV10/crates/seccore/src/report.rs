//! Reports of a scan: HTML (also what is printed), Markdown, CSV, JSON, SARIF and CycloneDX.
use crate::catalog::{self, words};
use crate::engine::Engine;
use crate::error::{err, Result};
use crate::model::{Asset, Finding, Severity};
use crate::standards;
use serde_json::{json, Value};
use std::collections::BTreeMap;

/// What goes into a report.
pub struct Options {
    pub english: bool,
    /// Also findings judged false, accepted or fixed.
    pub closed: bool,
    pub assets: bool,
    /// Standards to judge the scan by.
    pub standards: Vec<String>,
    /// Nothing below this.
    pub from: Severity,
}
impl Options {
    pub fn read(v: &Value) -> Options {
        Options { english: v["language"] == "en", closed: v["closed"] == true, assets: v["assets"] != false, standards: v["standards"].as_array().into_iter().flatten().filter_map(|s| s.as_str().map(String::from)).collect(), from: v["from"].as_str().and_then(Severity::parse).unwrap_or_default() }
    }
}

struct Data {
    scan: Value,
    findings: Vec<Finding>,
    assets: Vec<Asset>,
    standards: Vec<Value>,
    english: bool,
}
impl Data {
    fn t(&self, ko: &'static str, en: &'static str) -> &'static str {
        if self.english { en } else { ko }
    }
    fn text(&self, k: &str) -> &str {
        self.scan[k].as_str().unwrap_or("")
    }
    fn time(&self, k: &str) -> String {
        self.scan[k].as_i64().and_then(chrono::DateTime::from_timestamp_millis).map(|d| d.with_timezone(&chrono::Local).format("%Y-%m-%d %H:%M").to_string()).unwrap_or_default()
    }
    fn severity(&self, s: Severity) -> &'static str {
        match s {
            Severity::Critical => self.t("심각", "Critical"),
            Severity::High => self.t("높음", "High"),
            Severity::Medium => self.t("보통", "Medium"),
            Severity::Low => self.t("낮음", "Low"),
            Severity::Info => self.t("정보", "Info"),
        }
    }
    fn state(&self, s: &str) -> &'static str {
        match s {
            "confirmed" => self.t("확인됨", "Confirmed"),
            "false" => self.t("오탐", "False alarm"),
            "accepted" => self.t("위험 수용", "Accepted"),
            "fixed" => self.t("조치 완료", "Fixed"),
            _ => self.t("미확인", "Open"),
        }
    }
    fn asset_kind(&self, k: &str) -> &'static str {
        match k {
            "system" => self.t("시스템", "System"),
            "software" => self.t("서버 소프트웨어", "Server software"),
            "program" => self.t("프로그램", "Program"),
            "package" => self.t("패키지", "Package"),
            "library" => self.t("라이브러리", "Library"),
            "language" => self.t("언어", "Language"),
            "host" => self.t("장비", "Device"),
            "port" => self.t("포트", "Port"),
            "site" => self.t("사이트", "Site"),
            "database" => self.t("데이터베이스", "Database"),
            "cloud" => self.t("클라우드 자원", "Cloud resource"),
            _ => self.t("페이지", "Page"),
        }
    }
    fn verdict(&self, s: &str) -> &'static str {
        match s {
            "fail" => self.t("취약", "Fail"),
            "pass" => self.t("발견 없음", "Nothing found"),
            "manual" => self.t("사람이 확인", "For people"),
            _ => self.t("점검 안 함", "Not checked"),
        }
    }
    /// The importance the guide gives a requirement.
    fn grade(&self, c: &Value) -> &'static str {
        match c["grade"].as_str() { Some("high") => self.t("상", "High"), Some("medium") => self.t("중", "Medium"), Some("low") => self.t("하", "Low"), _ => "" }
    }
    fn count(&self, s: Severity) -> usize {
        self.findings.iter().filter(|f| f.severity == s && standards::counts(f)).count()
    }
}

/// The report's text and the usual ending of its file name.
pub fn make(engine: &Engine, scan: i64, format: &str, o: &Options) -> Result<(String, &'static str)> {
    let (scan_row, all, assets, looked) = { let s = engine.store(); (s.scan(scan)?, s.findings(scan)?, s.assets(scan)?, s.looked(scan)?) };
    let judged = o.standards.iter().filter_map(|id| standards::find(id)).map(|s| standards::judge(s, &all, &looked, o.english)).collect();
    if format == "cdx" {
        // A list of parts without its parts is none: whatever the other choices are.
        let l: Vec<Finding> = all.into_iter().filter(|f| f.severity >= o.from && (o.closed || standards::counts(f))).collect();
        return Ok((serde_json::to_string_pretty(&crate::sbom::make(&scan_row, &assets, &l))?, "cdx.json"));
    }
    let findings = all.into_iter().filter(|f| f.severity >= o.from && (o.closed || standards::counts(f))).collect();
    let d = Data { scan: scan_row, findings, assets: if o.assets { assets } else { vec![] }, standards: judged, english: o.english };
    Ok(match format {
        "html" => (html(&d), "html"),
        "md" => (markdown(&d), "md"),
        "csv" => (csv(&d), "csv"),
        "json" => (serde_json::to_string_pretty(&plain(&d))?, "json"),
        "sarif" => (serde_json::to_string_pretty(&sarif(&d))?, "sarif"),
        other => return err("data", other),
    })
}

/// A finding with its words, as the page and the JSON report show it.
pub fn full(f: &Finding, english: bool) -> Value {
    let w = words(f, english);
    let mut v = serde_json::to_value(f).unwrap_or_default();
    v["title"] = json!(w.title);
    v["detail"] = json!(w.detail);
    v["fix"] = json!(w.fix);
    v["standards"] = json!(standards::of(f));
    v
}
fn plain(d: &Data) -> Value {
    json!({ "tool": { "name": "MySecurityChecker", "version": env!("CARGO_PKG_VERSION") }, "scan": d.scan, "findings": d.findings.iter().map(|f| full(f, d.english)).collect::<Vec<_>>(), "assets": d.assets, "standards": d.standards })
}

fn sarif(d: &Data) -> Value {
    let mut rules: BTreeMap<&str, Value> = BTreeMap::new();
    for f in &d.findings {
        rules.entry(&f.rule).or_insert_with(|| {
            let (r, i) = (catalog::rule(&f.rule), usize::from(d.english));
            let pick = |t: Option<&[String; 2]>| t.map(|t| t[i].clone()).unwrap_or_default();
            json!({ "id": f.rule, "shortDescription": { "text": pick(r.map(|r| &r.title)) }, "help": { "text": pick(r.map(|r| &r.fix)) }, "properties": { "tags": ["security", f.cwe], "security-severity": format!("{:.1}", f.score.unwrap_or([0.0, 3.0, 5.5, 8.0, 9.5][f.severity as usize])) } })
        });
    }
    let results: Vec<Value> = d.findings.iter().map(|f| {
        let w = words(f, d.english);
        let (uri, line) = match (f.params.get("file"), f.params.get("line")) { (Some(u), l) => (u.clone(), l.and_then(|l| l.parse::<u64>().ok())), _ => (f.location.clone(), None) };
        let mut place = json!({ "artifactLocation": { "uri": uri } });
        if let Some(l) = line { place["region"] = json!({ "startLine": l }) }
        let mut r = json!({ "ruleId": f.rule, "level": match f.severity { Severity::Critical | Severity::High => "error", Severity::Medium => "warning", _ => "note" }, "message": { "text": format!("{}\n{}", w.title, w.detail) }, "locations": [{ "physicalLocation": place }], "partialFingerprints": { "securityChecker/v1": f.fingerprint } });
        if !standards::counts(f) { r["suppressions"] = json!([{ "kind": "external", "justification": f.note }]) }
        r
    }).collect();
    json!({ "$schema": "https://json.schemastore.org/sarif-2.1.0.json", "version": "2.1.0", "runs": [{ "tool": { "driver": { "name": "MySecurityChecker", "version": env!("CARGO_PKG_VERSION"), "rules": rules.into_values().collect::<Vec<_>>() } }, "results": results }] })
}

fn csv(d: &Data) -> String {
    // A cell that starts like a formula would run in a spreadsheet.
    let cell = |t: &str| { let t = if t.starts_with(['=', '+', '-', '@', '\t', '\r']) { format!("'{t}") } else { t.to_string() }; format!("\"{}\"", t.replace('"', "\"\"")) };
    let mut out = String::from("\u{feff}");
    let head = if d.english { ["Severity", "Title", "Location", "Rule", "CWE", "ID", "CVSS", "KEV", "Status", "Evidence", "What to do", "Note"] } else { ["심각도", "제목", "위치", "규칙", "CWE", "식별자", "CVSS", "KEV", "상태", "근거", "조치", "메모"] };
    out.push_str(&(head.map(cell).join(",") + "\r\n"));
    for f in &d.findings {
        let w = words(f, d.english);
        out.push_str(&([d.severity(f.severity), &w.title, &f.location, &f.rule, &f.cwe, &f.ids.join(" "), &f.score.map(|s| format!("{s:.1}")).unwrap_or_default(), if f.kev { "O" } else { "" }, d.state(&f.status), &f.evidence, &w.fix, &f.note].map(cell).join(",") + "\r\n"));
    }
    out
}

fn markdown(d: &Data) -> String {
    // Nothing found may become markup.
    let safe = |t: &str| t.replace('\\', "\\\\").replace('|', "\\|").replace('<', "&lt;").replace('`', "'").replace('\n', " ");
    let mut o = format!("# {}: {}\n\n", d.t("보안 검사 보고서", "Security report"), safe(d.text("name")));
    o.push_str(&format!("- {}: {}\n- {}: {} ~ {}\n- {}: {} / 100\n\n", d.t("대상", "Target"), safe(d.text("address")), d.t("검사 시각", "Scanned"), d.time("started"), d.time("ended"), d.t("점수", "Score"), d.scan["score"]));
    o.push_str(&format!("| {} |\n|{}\n| {} |\n\n", Severity::ALL.map(|s| d.severity(s)).join(" | "), "---|".repeat(5), Severity::ALL.map(|s| d.count(s).to_string()).join(" | ")));
    if !d.text("summary").is_empty() { o.push_str(&format!("## {}\n\n{}\n\n", d.t("요약 (AI)", "Summary (AI)"), d.text("summary").replace('<', "&lt;"))) }
    for s in Severity::ALL {
        for f in d.findings.iter().filter(|f| f.severity == s) {
            let w = words(f, d.english);
            let fence = "````";
            o.push_str(&format!("## [{}] {}\n\n- {}: {}\n- {}: {}\n", d.severity(s), safe(&w.title), d.t("위치", "Location"), safe(&f.location), d.t("상태", "Status"), d.state(&f.status)));
            if !f.cwe.is_empty() || !f.ids.is_empty() { o.push_str(&format!("- {} {}\n", f.cwe, f.ids.join(", "))) }
            o.push_str(&format!("\n{}\n\n**{}** {}\n\n", w.detail.replace('<', "&lt;"), d.t("조치:", "What to do:"), w.fix.replace('<', "&lt;")));
            if !f.evidence.is_empty() { o.push_str(&format!("{fence}\n{}\n{fence}\n\n", f.evidence.replace(fence, "'''"))) }
        }
    }
    for s in &d.standards {
        let all: Vec<&Value> = s["controls"].as_array().into_iter().flatten().collect();
        let w = |c: &Value, k: &str| safe(c[k].as_str().unwrap_or(""));
        o.push_str(&format!("## {} ({})\n\n| {} | {} | {} | {} |\n|---|---|---|---|\n", s["name"].as_str().unwrap_or(""), s["edition"].as_str().unwrap_or(""), d.t("항목", "Item"), d.t("내용", "Requirement"), d.t("중요도", "Importance"), d.t("결과", "Result")));
        for c in all.iter().filter(|c| c["state"] != "manual") { o.push_str(&format!("| {} | {} | {} | {} |\n", w(c, "code"), w(c, "name"), d.grade(c), d.verdict(c["state"].as_str().unwrap_or("")))) }
        if all.iter().any(|c| c["state"] == "manual") { o.push_str(&format!("\n{}\n\n", d.t("사람이 확인할 항목:", "For people to check:"))) }
        for c in all.iter().filter(|c| c["state"] == "manual") { o.push_str(&format!("- {} {}\n", w(c, "code"), w(c, "name"))) }
        o.push('\n');
    }
    o
}

pub fn escape(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}
const STYLE: &str = "body{font:10.5pt/1.55 'Segoe UI','Malgun Gothic',system-ui,sans-serif;color:#1d2433;margin:24px auto;max-width:900px;padding:0 20px;background:#fff}h1{font-size:20pt;margin:0 0 4px}h2{font-size:14pt;margin:26px 0 8px;padding-bottom:4px;border-bottom:2px solid #25409c;break-after:avoid}h3{font-size:11.5pt;margin:0 0 4px;break-after:avoid}table{border-collapse:collapse;width:100%;margin:6px 0 14px;font-size:9.5pt}th,td{border:1px solid #cfd6e4;padding:4px 7px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eef2fb;overflow-wrap:normal;word-break:keep-all}tr{break-inside:avoid}.f{border:1px solid #cfd6e4;border-left:6px solid var(--c);border-radius:4px;padding:9px 12px;margin:0 0 10px;break-inside:avoid-page}.m{color:#56607a;font-size:9pt;overflow-wrap:anywhere}pre{background:#f4f6fb;border:1px solid #dde3ef;border-radius:3px;padding:6px 8px;white-space:pre-wrap;overflow-wrap:anywhere;font:8.8pt/1.45 Consolas,'D2Coding',monospace;margin:6px 0}.b{display:inline-block;border-radius:3px;background:var(--c);color:#fff;padding:0 7px;font-size:9pt;font-weight:600}.n{display:flex;gap:10px;margin:12px 0}.n div{flex:1;text-align:center;border-top:5px solid var(--c);background:#f6f8fc;padding:8px 4px}.n b{display:block;font-size:18pt;line-height:1.2}p{margin:4px 0}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}@media print{body{margin:0;max-width:none;padding:0}}";
fn colour(s: Severity) -> &'static str {
    ["#5b6b8c", "#2b7bbb", "#b26a00", "#d2410f", "#a1123a"][s as usize]
}
fn paragraphs(t: &str) -> String {
    t.split("\n\n").map(|p| format!("<p>{}</p>", escape(p).replace('\n', "<br>"))).collect()
}

fn html(d: &Data) -> String {
    let e = |k: &str| escape(d.text(k));
    let title = format!("{} — {}", d.t("보안 검사 보고서", "Security report"), e("name"));
    let mut o = format!("<!DOCTYPE html><html lang=\"{}\"><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'\"><title>{title}</title><style>{STYLE}</style></head><body>", d.t("ko", "en"));
    o.push_str(&format!("<h1>{title}</h1><table><tr><th>{}</th><td>{}</td><th>{}</th><td>{}</td></tr><tr><th>{}</th><td>{} ~ {}</td><th>{}</th><td><b>{}</b> / 100</td></tr></table>", d.t("대상", "Target"), if d.text("address").is_empty() { d.t("이 컴퓨터", "This computer").into() } else { e("address") }, d.t("종류", "Kind"), match d.text("kind") { "host" => d.t("PC·서버", "Computer"), "network" => d.t("네트워크", "Network"), "web" => d.t("웹 사이트", "Web site"), "database" => d.t("데이터베이스", "Database"), "cloud" => d.t("클라우드", "Cloud account"), "image" => d.t("컨테이너 이미지", "Container image"), _ => d.t("소스·라이브러리", "Source and libraries") }, d.t("검사 시각", "Scanned"), d.time("started"), d.time("ended"), d.t("점수", "Score"), d.scan["score"]));
    if d.text("state") != "done" { o.push_str(&format!("<p><b>{}</b></p>", d.t("검사가 끝까지 진행되지 않았습니다. 아래 결과는 일부입니다.", "The scan did not run to the end. These results are partial."))) }
    o.push_str("<div class=\"n\">");
    for s in Severity::ALL { o.push_str(&format!("<div style=\"--c:{}\"><b>{}</b>{}</div>", colour(s), d.count(s), d.severity(s))) }
    o.push_str("</div>");
    if !d.text("summary").is_empty() { o.push_str(&format!("<h2>{}</h2>{}", d.t("요약 (AI가 작성, 확인 필요)", "Summary (written by AI, to be verified)"), paragraphs(d.text("summary")))) }
    if !d.standards.is_empty() {
        o.push_str(&format!("<h2>{}</h2><table><tr><th>{}</th><th>{}</th><th>{}</th><th>{}</th><th>{}</th></tr>", d.t("규정·표준별 결과", "Results by regulation and standard"), d.t("규정·표준", "Standard"), d.verdict("fail"), d.verdict("pass"), d.verdict("none"), d.verdict("manual")));
        for s in &d.standards { o.push_str(&format!("<tr><td>{} ({})</td><td>{}</td><td>{}</td><td>{}</td><td>{}</td></tr>", escape(s["name"].as_str().unwrap_or("")), escape(s["edition"].as_str().unwrap_or("")), s["sums"]["fail"], s["sums"]["pass"], s["sums"]["none"], s["sums"]["manual"])) }
        o.push_str(&format!("</table><p class=\"m\">{}</p>", d.t("자동 점검으로 알 수 있는 것만 판정합니다. '발견 없음'은 점검한 범위에서 문제를 찾지 못했다는 뜻이며, 인증이나 적합성을 증명하지 않습니다.", "Only what a program can check is judged. 'Nothing found' means no problem was seen where we looked; it is no proof of certification or compliance.")));
    }
    o.push_str(&format!("<h2>{} ({})</h2>", d.t("발견 항목", "Findings"), d.findings.len()));
    if d.findings.is_empty() { o.push_str(&format!("<p>{}</p>", d.t("발견된 항목이 없습니다.", "Nothing was found."))) }
    for f in &d.findings {
        let w = words(f, d.english);
        let mut more: Vec<String> = Vec::new();
        if !f.cwe.is_empty() { more.push(escape(&f.cwe)) }
        if !f.ids.is_empty() { more.push(escape(&f.ids.join(", "))) }
        if let Some(s) = f.score { more.push(format!("CVSS {s:.1}")) }
        if let Some(p) = f.epss { more.push(format!("EPSS {:.1}%", p * 100.0)) }
        if f.kev { more.push(d.t("실제 공격에 쓰임(KEV)", "Exploited in the wild (KEV)").into()) }
        let codes: Vec<String> = standards::of(f).into_iter().filter(|(id, _)| d.standards.iter().any(|s| s["id"] == id.as_str())).map(|(id, c)| format!("{}: {}", standards::find(&id).map(|s| s.name[usize::from(d.english)].clone()).unwrap_or(id), c.join(", "))).collect();
        o.push_str(&format!("<div class=\"f\" style=\"--c:{}\"><h3><span class=\"b\">{}</span> {}</h3><div class=\"m\">{} · {}{}</div>{}<p><b>{}</b> {}</p>", colour(f.severity), d.severity(f.severity), escape(&w.title), escape(&f.location), d.state(&f.status), if more.is_empty() { String::new() } else { format!(" · {}", more.join(" · ")) }, paragraphs(&w.detail), d.t("조치:", "What to do:"), escape(&w.fix).replace('\n', "<br>")));
        if !f.evidence.is_empty() { o.push_str(&format!("<pre>{}</pre>", escape(&f.evidence))) }
        if !f.note.is_empty() { o.push_str(&format!("<p class=\"m\">{}: {}</p>", d.t("메모", "Note"), escape(&f.note))) }
        if !codes.is_empty() { o.push_str(&format!("<div class=\"m\">{}</div>", escape(&codes.join(" / ")))) }
        o.push_str("</div>");
    }
    for s in &d.standards {
        let all: Vec<&Value> = s["controls"].as_array().into_iter().flatten().collect();
        let w = |c: &Value, k: &str| escape(c[k].as_str().unwrap_or(""));
        o.push_str(&format!("<h2>{} ({})</h2>", w(s, "name"), w(s, "edition")));
        // First what was judged, under the guide's own headings; what is left to people is only listed.
        for people in [false, true] {
            let rows: Vec<&&Value> = all.iter().filter(|c| (c["state"] == "manual") == people).collect();
            if rows.is_empty() { continue }
            if people { o.push_str(&format!("<h3>{}</h3>", d.t("사람이 확인할 항목", "For people to check"))) }
            o.push_str(&format!("<table><tr><th>{}</th><th>{}</th><th>{}</th>{}</tr>", d.t("항목", "Item"), d.t("내용", "Requirement"), d.t("중요도", "Importance"), if people { String::new() } else { format!("<th>{}</th>", d.t("결과", "Result")) }));
            let mut part = String::new();
            for c in rows {
                if w(c, "part") != part { part = w(c, "part"); if !part.is_empty() { o.push_str(&format!("<tr><th colspan=\"{}\">{part}</th></tr>", if people { 3 } else { 4 })) } }
                let st = c["state"].as_str().unwrap_or("");
                let result = if people { String::new() } else { format!("<td style=\"white-space:nowrap;{}\">{}</td>", match st { "fail" => "color:#a1123a;font-weight:700", "pass" => "color:#0a7a4b", _ => "color:#56607a" }, d.verdict(st)) };
                o.push_str(&format!("<tr><td>{}</td><td>{}</td><td style=\"white-space:nowrap\">{}</td>{result}</tr>", w(c, "code"), w(c, "name"), d.grade(c)));
            }
            o.push_str("</table>");
        }
    }
    let shown: Vec<&Asset> = d.assets.iter().filter(|a| a.kind != "page").take(1000).collect();
    if !shown.is_empty() {
        o.push_str(&format!("<h2>{} ({})</h2><table><tr><th>{}</th><th>{}</th><th>{}</th><th>{}</th></tr>", d.t("자산", "Assets"), d.assets.len(), d.t("종류", "Kind"), d.t("이름", "Name"), d.t("버전", "Version"), d.t("위치", "Location")));
        for a in shown { o.push_str(&format!("<tr><td>{}</td><td>{}</td><td>{}</td><td>{}</td></tr>", d.asset_kind(&a.kind), escape(&a.name), escape(&a.version), if a.kind == "language" { format!("{} {}", d.t("파일", "Files:"), escape(&a.location)) } else { escape(&a.location) })) }
        o.push_str("</table>");
    }
    o.push_str(&format!("<p class=\"m\">MySecurityChecker {} · {}</p></body></html>", env!("CARGO_PKG_VERSION"), d.t("자동 점검은 모든 취약점을 찾지 못합니다.", "No automatic check finds every vulnerability.")));
    o
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Target;

    #[test]
    fn every_format_in_both_languages_and_nothing_found_becomes_markup() {
        let dir = tempfile::tempdir().unwrap();
        let e = Engine::open(dir.path(), false, false).unwrap();
        let id = {
            let s = e.store();
            let id = s.begin_scan(&Target { name: "<b>t".into(), kind: "source".into(), address: "/p".into(), ..Default::default() }).unwrap();
            let mut f = Finding::of("code.eval", "a.py:3").evidence("=cmd|<script>alert(1)</script>").param("file", "a.py").param("line", 3);
            f.mark();
            s.add_finding(id, &f).unwrap();
            s.end_scan(id, "done", "", &[], &["code.eval".into(), "code.sql-join".into()]).unwrap();
            id
        };
        for language in ["ko", "en"] {
            let o = Options::read(&json!({ "language": language, "standards": ["owasp-2025", "isms-p"] }));
            let get = |f: &str| make(&e, id, f, &o).unwrap().0;
            let h = get("html");
            assert!(!h.contains("<script>") && !h.contains("<b>t") && h.contains("A05:2025"));
            assert!(get("md").contains("a.py:3"));
            assert!(get("csv").contains("\"'=cmd|"));
            let s: Value = serde_json::from_str(&get("sarif")).unwrap();
            assert_eq!(s["runs"][0]["results"][0]["locations"][0]["physicalLocation"]["region"]["startLine"], 3);
            let j: Value = serde_json::from_str(&get("json")).unwrap();
            assert_eq!(j["findings"][0]["standards"]["owasp-2025"][0], "A05:2025");
        }
        assert!(make(&e, id, "exe", &Options::read(&json!({}))).is_err());
        e.close();
    }
}
