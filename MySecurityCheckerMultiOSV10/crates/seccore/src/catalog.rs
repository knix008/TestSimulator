//! The words and patterns of every check (rules/*.toml and the plain tables rules/*.txt), read once.
use crate::model::{Confidence, Finding, Severity};
use fancy_regex::Regex;
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::OnceLock;

#[derive(Debug, Clone, Default)]
pub struct Rule {
    pub id: String,
    pub severity: Severity,
    pub cwe: String,
    pub title: [String; 2],
    pub detail: [String; 2],
    pub fix: [String; 2],
}

/// A pattern looked for in files of some kinds.
pub struct Pattern {
    pub id: String,
    pub kinds: Vec<String>,
    pub confidence: Confidence,
    pub find: Regex,
    pub unless: Option<Regex>,
    /// Fires once when the whole file does not have the pattern.
    pub absent: bool,
    /// Sees the whole file instead of one line.
    pub whole: bool,
}
pub struct SecretPattern {
    pub id: String,
    pub name: String,
    pub find: regex::Regex,
    pub entropy: f64,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Row {
    id: String,
    sev: String,
    cwe: String,
    conf: String,
    ko: String,
    en: String,
    dko: String,
    den: String,
    fko: String,
    fen: String,
    name: String,
    re: String,
    not: Option<String>,
    r#in: Vec<String>,
    absent: bool,
    whole: bool,
    entropy: f64,
}
#[derive(Deserialize, Default)]
#[serde(default)]
struct File {
    rule: Vec<Row>,
    code: Vec<Row>,
    secret: Vec<Row>,
}

pub struct Catalog {
    pub rules: HashMap<String, Rule>,
    pub order: Vec<String>,
    pub patterns: Vec<Pattern>,
    pub secrets: Vec<SecretPattern>,
}

fn load() -> Catalog {
    let mut c = Catalog { rules: HashMap::new(), order: vec![], patterns: vec![], secrets: vec![] };
    for text in [include_str!("../rules/catalog.toml"), include_str!("../rules/code.toml"), include_str!("../rules/code-more.toml"), include_str!("../rules/config.toml"), include_str!("../rules/secrets.toml")] {
        let f: File = toml::from_str(text).expect("the rule files are part of the program");
        for r in f.rule {
            c.add(&r, [r.ko.clone(), r.en.clone()], [r.dko.clone(), r.den.clone()], [r.fko.clone(), r.fen.clone()]);
        }
        for r in f.code {
            let more = |ko: &str, en: &str| [format!("{}. {ko}", r.ko), format!("{}. {en}", r.en)];
            let detail = if r.conf == "high" { more("표시된 줄에서 바로 확인됩니다.", "It is visible in the marked line.") } else { more("글자 모양으로 찾은 결과이므로, 밖에서 온 값이 실제로 여기까지 닿는지 확인하세요.", "Found by its form: check whether a value from outside really gets here.") };
            c.add(&r, [r.ko.clone(), r.en.clone()], detail, [r.fko.clone(), r.fen.clone()]);
            let re = |t: &str| Regex::new(t).unwrap_or_else(|e| panic!("{}: {e}", r.id));
            c.patterns.push(Pattern { id: r.id.clone(), kinds: r.r#in.clone(), confidence: match r.conf.as_str() { "high" => Confidence::High, "low" => Confidence::Low, _ => Confidence::Medium }, find: re(&r.re), unless: r.not.as_deref().map(re), absent: r.absent, whole: r.whole });
        }
        for r in f.secret {
            c.add(
                &Row { cwe: "CWE-798".into(), id: r.id.clone(), sev: r.sev.clone(), ..Default::default() },
                [format!("파일에 남은 비밀 값: {}", if r.ko.is_empty() { &r.name } else { &r.ko }), format!("Secret left in a file: {}", r.name)],
                ["이 파일을 볼 수 있는 사람은 누구나 이 값을 쓸 수 있습니다. 버전 관리에 올렸다면 지워도 기록에 남습니다.".into(), "Whoever can read this file can use it. If it was committed, it stays in the history even after deleting it.".into()],
                ["먼저 발급한 곳에서 이 값을 폐기하고 새로 만드세요. 새 값은 환경 변수나 비밀 저장소에 두세요.".into(), "First revoke it where it was issued and make a new one. Keep the new one in an environment variable or a secret store.".into()],
            );
            c.secrets.push(SecretPattern { find: regex::Regex::new(&r.re).unwrap_or_else(|e| panic!("{}: {e}", r.id)), id: r.id, name: r.name, entropy: r.entropy });
        }
    }
    // One rule a line: id|severity|CWE|title ko|title en|meaning ko|meaning en|remedy ko|remedy en.
    for text in [include_str!("../rules/host.txt"), include_str!("../rules/server.txt"), include_str!("../rules/device.txt"), include_str!("../rules/net.txt"), include_str!("../rules/web.txt"), include_str!("../rules/privacy.txt"), include_str!("../rules/db.txt"), include_str!("../rules/cloud.txt"), include_str!("../rules/image.txt"), include_str!("../rules/watch.txt")] {
        for l in text.lines().filter(|l| !l.is_empty() && !l.starts_with('#')) {
            let [id, sev, cwe, ko, en, dko, den, fko, fen] = l.split('|').collect::<Vec<_>>()[..] else { panic!("not nine parts: {l}") };
            let two = |a: &str, b: &str| [a.to_string(), b.to_string()];
            c.add(&Row { id: id.into(), sev: sev.into(), cwe: cwe.into(), ..Default::default() }, two(ko, en), two(dko, den), two(fko, fen));
        }
    }
    c
}
impl Catalog {
    fn add(&mut self, r: &Row, title: [String; 2], detail: [String; 2], fix: [String; 2]) {
        let severity = Severity::parse(&r.sev).unwrap_or_else(|| panic!("{}: severity", r.id));
        let old = self.rules.insert(r.id.clone(), Rule { id: r.id.clone(), severity, cwe: r.cwe.clone(), title, detail, fix });
        assert!(old.is_none(), "{} twice", r.id);
        self.order.push(r.id.clone());
    }
}

pub fn all() -> &'static Catalog {
    static C: OnceLock<Catalog> = OnceLock::new();
    C.get_or_init(load)
}
pub fn rule(id: &str) -> Option<&'static Rule> {
    all().rules.get(id)
}

fn fill(text: &str, f: &Finding, english: bool) -> String {
    let mut out = text.to_string();
    for (k, v) in &f.params {
        out = out.replace(&format!("{{{k}}}"), v);
    }
    if out.contains("{fixed}") {
        out = out.replace("{fixed}", if english { "see the references" } else { "참고 링크에서 확인" });
    }
    out
}

/// Title, explanation and remedy of a finding in one language.
pub struct Words {
    pub title: String,
    pub detail: String,
    pub fix: String,
}
pub fn words(f: &Finding, english: bool) -> Words {
    let i = usize::from(english);
    let (mut title, mut detail, mut fix) = match rule(&f.rule) {
        Some(r) => (fill(&r.title[i], f, english), fill(&r.detail[i], f, english), fill(&r.fix[i], f, english)),
        None => (f.rule.clone(), String::new(), String::new()),
    };
    if !f.title.is_empty() {
        title = if f.rule.starts_with("vuln.") { format!("{title} — {}", f.title) } else { f.title.clone() };
    }
    if !f.detail.is_empty() {
        detail = if f.rule.starts_with("vuln.") { format!("{detail}\n\n{}", f.detail) } else { f.detail.clone() };
    }
    if let Some(own) = f.params.get("fix").filter(|x| !x.is_empty()) {
        fix = own.clone();
    }
    Words { title, detail, fix }
}

/// The OWASP Top 10 (2021) group of a weakness.
pub fn owasp(cwe: &str) -> &'static str {
    let n: u32 = cwe.trim_start_matches("CWE-").parse().unwrap_or(0);
    match n {
        22 | 200 | 284 | 613 | 352 | 377 | 530 | 538 | 548 | 601 | 668 | 732 | 285 | 359 | 540 | 639 | 862 | 863 | 1275 | 269 | 250 | 653 | 59 | 706 => "A01:2021",
        256 | 295..=298 | 311 | 316 | 319 | 324 | 326..=328 | 759 | 916 | 338 | 345 | 347 | 523 => "A02:2021",
        78 | 79 | 89 | 90 | 20 | 77 | 94 | 95 | 97 | 98 | 113 | 120 | 134 | 242 | 610 | 643 | 644 | 917 | 943 | 1336 | 1321 => "A03:2021",
        209 | 257 | 539 | 807 | 312 | 434 | 441 | 444 | 522 | 525 | 472 | 598 | 650 | 1021 => "A04:2021",
        489 | 611 | 614 | 693 | 615 | 942 | 1004 | 1188 | 1392 | 430 | 1326 => "A05:2021",
        1104 | 1357 | 1395 => "A06:2021",
        258 | 262 | 263 | 287 | 290 | 294 | 306 | 307 | 308 | 521 | 640 | 798 | 804 => "A07:2021",
        353 | 426..=428 | 494 | 502 | 506 | 565 | 915 | 829 => "A08:2021",
        532 | 778 => "A09:2021",
        918 => "A10:2021",
        _ => "",
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_rule_speaks_both_languages() {
        let c = all();
        assert!(c.rules.len() > 180, "{}", c.rules.len());
        for r in c.rules.values() {
            for i in 0..2 {
                assert!(!r.title[i].is_empty() && !r.detail[i].is_empty() && !r.fix[i].is_empty(), "{}", r.id);
            }
            assert!(r.title[1].is_ascii() && r.detail[1].is_ascii() && r.fix[1].is_ascii(), "{}", r.id);
            assert!(r.cwe.is_empty() || !owasp(&r.cwe).is_empty() || matches!(r.cwe.as_str(), "CWE-350" | "CWE-704" | "CWE-400" | "CWE-770" | "CWE-406" | "CWE-1333" | "CWE-121" | "CWE-122" | "CWE-125" | "CWE-190" | "CWE-367" | "CWE-390" | "CWE-404" | "CWE-416" | "CWE-457" | "CWE-476" | "CWE-488" | "CWE-495" | "CWE-496" | "CWE-754" | "CWE-787" | "CWE-835"), "{} {}", r.id, r.cwe);
        }
    }
}
