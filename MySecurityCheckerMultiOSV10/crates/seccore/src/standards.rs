//! Regulations and standards: each requirement linked to the checks that say something about it.
//! A scan can show that a requirement is broken, or that nothing was found where we looked. It can
//! never prove that an organization complies; requirements about people and paper stay manual.
use crate::catalog;
use crate::model::{Finding, Severity};
use crate::store::Answers;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::sync::OnceLock;

pub struct Control {
    pub code: String,
    pub name: [String; 2],
    checks: Vec<Check>,
}
enum Check {
    /// A rule id, or its beginning when `open`; `at`: only where the place or evidence begins with this.
    Rule { id: String, open: bool, end: String, at: String },
    Cwe(String),
    /// An OWASP Top 10 (2021) group, by our own mapping.
    Group(String),
}
pub struct Standard {
    pub id: String,
    pub group: String,
    pub kinds: Vec<String>,
    pub name: [String; 2],
    pub edition: String,
    pub url: String,
    pub controls: Vec<Control>,
}

fn check(t: &str) -> Check {
    if t.starts_with("CWE-") { return Check::Cwe(t.into()) }
    if t.starts_with('A') && t.contains(":20") { return Check::Group(t.into()) }
    let (rule, at) = t.split_once('@').unwrap_or((t, ""));
    let (id, end) = rule.split_once('*').unwrap_or((rule, ""));
    Check::Rule { id: id.into(), open: rule.contains('*'), end: end.into(), at: at.into() }
}
fn read(text: &str) -> Standard {
    let mut lines = text.lines();
    let head: Vec<&str> = lines.next().unwrap_or("").split('|').collect();
    let controls = lines.map(|l| {
        let p: Vec<&str> = l.split('|').collect();
        assert_eq!(p.len(), 4, "{l}");
        Control { code: p[0].into(), name: [p[1].into(), p[2].into()], checks: p[3].split(',').filter(|c| !c.is_empty()).map(check).collect() }
    }).collect();
    Standard { id: head[0].into(), group: head[1].into(), kinds: head[2].split(',').map(String::from).collect(), name: [head[3].into(), head[4].into()], edition: head[5].into(), url: head[6].into(), controls }
}
pub fn all() -> &'static [Standard] {
    static S: OnceLock<Vec<Standard>> = OnceLock::new();
    S.get_or_init(|| {
        macro_rules! files { ($($n:literal)*) => { vec![$(read(include_str!(concat!("../rules/standards/", $n, ".txt")))),*] } }
        files!["kisa-unix" "kisa-windows" "kisa-pc" "kisa-web" "kisa-webserver" "kisa-db" "kisa-cloud" "sw-weakness" "isms-p" "privacy" "finance" "owasp-2025" "owasp-2021" "owasp-api" "owasp-asvs" "cwe-top25" "iso-27001" "nist-csf" "nist-800-53" "cis-controls" "pci-dss" "soc2" "hipaa" "gdpr" "iec-62443"]
    })
}
pub fn find(id: &str) -> Option<&'static Standard> {
    all().iter().find(|s| s.id == id)
}

impl Check {
    fn covers_rule(&self, rule: &str, cwe: &str) -> bool {
        match self {
            Check::Rule { id, open, end, .. } => if *open { rule.starts_with(id.as_str()) && rule.ends_with(end.as_str()) } else { rule == id },
            Check::Cwe(c) => cwe == c,
            Check::Group(g) => catalog::owasp(cwe) == g,
        }
    }
    fn covers(&self, f: &Finding) -> bool {
        if !self.covers_rule(&f.rule, &f.cwe) { return false }
        match self {
            Check::Rule { at, .. } if !at.is_empty() => f.location.to_lowercase().starts_with(at.as_str()),
            // What a known vulnerability is like inside somebody else's product is not a flaw of this code.
            Check::Cwe(_) | Check::Group(_) if f.rule.starts_with("vuln.") => self.covers_rule(&f.rule, "CWE-1395"),
            _ => true,
        }
    }
}
impl Control {
    pub fn covers(&self, f: &Finding) -> bool {
        self.checks.iter().any(|c| c.covers(f))
    }
    pub fn manual(&self) -> bool {
        self.checks.is_empty()
    }
}

/// The requirements a finding breaks: standard id → codes.
pub fn of(f: &Finding) -> BTreeMap<String, Vec<String>> {
    all().iter().filter_map(|s| {
        let codes: Vec<String> = s.controls.iter().filter(|c| c.covers(f)).map(|c| c.code.clone()).collect();
        (!codes.is_empty()).then(|| (s.id.clone(), codes))
    }).collect()
}

/// Whether a finding still counts.
pub fn counts(f: &Finding) -> bool {
    !matches!(f.status.as_str(), "false" | "accepted" | "fixed")
}

/// A standard against one scan. States: fail (something found), pass (looked at, nothing found),
/// none (this scan did not look), manual (no program can tell).
pub fn judge(s: &Standard, findings: &[Finding], looked: &[String], answers: &Answers, english: bool) -> Value {
    let i = usize::from(english);
    let looked: Vec<(&str, &str)> = looked.iter().map(|r| (r.as_str(), catalog::rule(r).map(|r| r.cwe.as_str()).unwrap_or(""))).collect();
    let mut sums: BTreeMap<&str, usize> = ["fail", "pass", "none", "manual", "na"].map(|k| (k, 0)).into();
    let rows: Vec<Value> = s.controls.iter().map(|c| {
        let hits: Vec<&Finding> = findings.iter().filter(|f| counts(f) && c.covers(f)).collect();
        // Being informed of something is not a violation.
        let broken = hits.iter().any(|f| f.severity > Severity::Info);
        let state = if c.manual() { "manual" } else if broken { "fail" } else if c.checks.iter().any(|k| looked.iter().any(|(r, w)| k.covers_rule(r, w))) { "pass" } else { "none" };
        // Where the program has nothing to say, a person's answer counts.
        let answer = answers.get(&s.id).and_then(|m| m.get(&c.code)).filter(|_| matches!(state, "manual" | "none"));
        let own = state;
        let state = match answer.map(|a| a.state.as_str()) { Some("pass") => "pass", Some("fail") => "fail", Some("na") => "na", _ => state };
        *sums.get_mut(state).unwrap() += 1;
        json!({ "code": c.code, "name": c.name[i], "state": state, "own": own, "answer": answer, "worst": hits.iter().map(|f| f.severity).max().map(|s| s.name()), "findings": hits.iter().map(|f| f.id).collect::<Vec<_>>() })
    }).collect();
    let judged = sums["fail"] + sums["pass"];
    json!({ "id": s.id, "group": s.group, "name": s.name[i], "edition": s.edition, "url": s.url, "sums": sums, "rate": if judged == 0 { Value::Null } else { json!((sums["pass"] * 100) as f64 / judged as f64) }, "controls": rows })
}
/// The standards that say something about a kind of target.
pub fn fitting(kind: &str) -> impl Iterator<Item = &'static Standard> + '_ {
    all().iter().filter(move |s| s.kinds.iter().any(|k| k == kind))
}

/// Rules a requirement asks for but nobody wrote (tests).
pub fn unknown() -> Vec<String> {
    let rules: HashSet<&str> = catalog::all().rules.keys().map(String::as_str).collect();
    all().iter().flat_map(|s| s.controls.iter().map(move |c| (s, c))).flat_map(|(s, c)| c.checks.iter().map(move |k| (s, c, k))).filter_map(|(s, c, k)| match k {
        Check::Rule { id, open, .. } if !(rules.contains(id.as_str()) || *open && rules.iter().any(|r| k.covers_rule(r, ""))) => Some(format!("{} {}: {id}", s.id, c.code)),
        _ => None,
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_person_answers_what_no_program_can_check() {
        let s = find("iso-27001").unwrap();
        let code = &s.controls.iter().find(|c| c.manual()).unwrap().code;
        let answer = |state: &str| Answers::from([(s.id.clone(), [(code.clone(), crate::store::Answer { state: state.into(), note: "x".into(), at: 1 })].into())]);
        let state = |a: &Answers| judge(s, &[], &[], a, true)["controls"].as_array().unwrap().iter().find(|c| c["code"] == code.as_str()).unwrap()["state"].clone();
        assert_eq!(state(&Answers::new()), "manual");
        for x in ["pass", "fail", "na"] { assert_eq!(state(&answer(x)), x) }
    }

    #[test]
    fn standards_are_complete_and_name_real_checks() {
        assert_eq!(unknown(), Vec::<String>::new());
        let size = |id: &str| find(id).unwrap().controls.len();
        assert_eq!([size("kisa-unix"), size("kisa-windows"), size("kisa-pc"), size("kisa-web"), size("kisa-webserver"), size("kisa-db"), size("kisa-cloud")], [67, 64, 18, 21, 26, 26, 19]);
        assert_eq!([size("sw-weakness"), size("isms-p"), size("iso-27001"), size("cwe-top25"), size("cis-controls"), size("nist-csf")], [49, 101, 93, 25, 18, 22]);
        for s in all() {
            let codes: HashSet<&str> = s.controls.iter().map(|c| c.code.as_str()).collect();
            assert_eq!(codes.len(), s.controls.len(), "{}: a code twice", s.id);
            assert!(s.controls.iter().all(|c| c.name[1].is_ascii()), "{}", s.id);
        }
    }
    #[test]
    fn a_requirement_fails_passes_or_was_not_looked_at() {
        let mut f = Finding::of("host.file-mode", "/etc/shadow");
        f.id = 7;
        let looked = vec!["host.file-mode".to_string(), "host.uid0".into()];
        let state = |v: &Value, code: &str| v["controls"].as_array().unwrap().iter().find(|c| c["code"] == code).unwrap()["state"].as_str().unwrap().to_string();
        let v = judge(find("kisa-unix").unwrap(), &[f.clone()], &looked, &Answers::new(), false);
        assert_eq!([state(&v, "U-18"), state(&v, "U-16"), state(&v, "U-05"), state(&v, "U-02"), state(&v, "U-07")], ["fail", "pass", "pass", "none", "manual"]);
        f.status = "accepted".into();
        assert_eq!(state(&judge(find("kisa-unix").unwrap(), &[f], &looked, &Answers::new(), false), "U-18"), "pass");
        let sql = of(&Finding::of("web.sqli-error", "x"));
        assert!(sql["owasp-2025"] == ["A05:2025"] && sql["kisa-web"] == ["CI-02"] && sql["pci-dss"].contains(&"6.2.4".into()) && sql["sw-weakness"] == ["1-1"]);
    }
}
