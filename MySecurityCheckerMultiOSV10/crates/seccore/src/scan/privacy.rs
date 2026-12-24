//! Personal data in the files of a project, and secrets that were deleted but stay in its version history.
use super::source::secrets_in;
use super::{web_more, Job};
use crate::error::Result;
use crate::model::{Confidence, Finding, Severity};
use crate::util::mask;
use regex::Regex;
use std::collections::BTreeSet;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::sync::OnceLock;

/// Numbers the card brands publish for tests.
const TEST_CARDS: &[&str] = &["4111111111111111", "4242424242424242", "5555555555554444", "5105105105105100", "378282246310005", "371449635398431", "4012888888881881", "6011111111111117", "4000056655665556", "3530111333300000", "2223003122003222", "4000000000000002", "5200828282828210", "3566002020360505"];

pub fn personal_in(rel: &str, text: &str) -> Vec<Finding> {
    let test = rel.to_lowercase().split('/').any(|p| p.contains("test") || p.contains("fixture") || p.contains("mock") || p.contains("spec") || p.contains("example"));
    let line = |at: usize| text[..at].bytes().filter(|b| *b == b'\n').count() + 1;
    let mut out: Vec<Finding> = vec![];
    for (what, rule) in [("resident", "pii.resident"), ("card", "pii.card")] {
        let l: Vec<_> = web_more::personal(text).into_iter().filter(|p| p.0 == what && !TEST_CARDS.contains(&p.2.replace(['-', ' '], "").as_str())).collect();
        if let Some(first) = l.first() {
            let mut f = Finding::of(rule, format!("{rel}:{}", line(first.1))).param("file", rel).param("line", line(first.1)).evidence(format!("{} × {}", mask(&first.2), l.len()));
            if test { f.severity = Severity::Low; f.confidence = Confidence::Low }
            out.push(f);
        }
    }
    // Lists of people are in data, not in code.
    if [".csv", ".tsv", ".sql", ".json", ".txt", ".xml", ".log", ".yaml", ".yml", ".dump"].iter().any(|e| rel.to_lowercase().ends_with(e)) {
        static C: OnceLock<Regex> = OnceLock::new();
        let r = C.get_or_init(|| Regex::new(r"\b01[016789][- .]?\d{3,4}[- .]?\d{4}\b|\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b").unwrap());
        let people: BTreeSet<&str> = r.find_iter(text).map(|m| m.as_str()).filter(|t| !["example.", "test.", "noreply", "no-reply", "localhost", "users.noreply"].iter().any(|n| t.to_lowercase().contains(n))).collect();
        if people.len() >= 30 {
            let mut f = Finding::of("pii.contacts", rel).param("file", rel).param("count", people.len()).confidence(Confidence::Medium).evidence(people.iter().take(3).map(|p| mask(p)).collect::<Vec<_>>().join("\n"));
            if test { f.severity = Severity::Low; f.confidence = Confidence::Low }
            out.push(f);
        }
    }
    out
}

const MOST: usize = 256 << 20;

/// Reads every added line of every version with the user's own git. `known`: secrets the files have now.
pub fn history(job: &Job, root: &Path, known: &BTreeSet<String>) -> Result<()> {
    if !root.join(".git").exists() { return Ok(()) }
    job.step("history", 0, 0);
    let mut c = std::process::Command::new("git");
    // A project's own settings may name programs to run: none of them is used.
    c.arg("-C").arg(root).args(["--no-pager", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "diff.external=", "log", "--all", "-p", "--no-color", "--no-ext-diff", "--no-textconv", "--no-show-signature", "-U0", "--diff-filter=AM", "--max-count=20000", "--format=commit %h"]);
    c.env("GIT_TERMINAL_PROMPT", "0").env("GIT_OPTIONAL_LOCKS", "0").stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    let Ok(mut child) = c.spawn() else {
        job.note("no-git", "");
        return Ok(());
    };
    let mut lines = BufReader::new(child.stdout.take().expect("piped"));
    let (mut commit, mut file, mut added) = (String::new(), String::new(), String::new());
    let mut seen: BTreeSet<String> = known.clone();
    let (mut size, mut commits, mut cut) = (0, 0, false);
    let mut look = |commit: &str, file: &str, added: &mut String| {
        if added.is_empty() { return }
        for f in secrets_in(file, added) {
            let Some(key) = f.params.get("key").cloned() else { continue };
            if !seen.insert(key.clone()) { continue }
            let name = crate::catalog::rule(&f.rule).map(|r| r.title[1].trim_start_matches("Secret left in a file: ").to_string()).unwrap_or_default();
            let mut g = Finding::of("secret.in-history", format!("{commit}:{file}")).param("name", name).param("file", format!("git:{file}")).param("key", key).evidence(f.evidence.clone()).confidence(f.confidence);
            if f.severity < g.severity { g.severity = f.severity }
            job.add(g);
        }
        added.clear();
    };
    let mut raw = vec![];
    while !job.stopped() {
        raw.clear();
        match lines.read_until(b'\n', &mut raw) { Ok(n) if n > 0 => size += n, _ => break }
        if size > MOST { cut = true; break }
        // Not one very long line of a packed file.
        if raw.len() > 4000 { continue }
        let l = String::from_utf8_lossy(&raw);
        if let Some(h) = l.strip_prefix("commit ") {
            look(&commit, &file, &mut added);
            commit = h.trim().into();
            file.clear();
            commits += 1;
            if commits % 50 == 0 { job.step("history", commits, 0) }
        } else if let Some(f) = l.strip_prefix("+++ ") {
            look(&commit, &file, &mut added);
            file = f.trim().trim_start_matches("b/").trim_matches('"').into();
        } else if let Some(t) = l.strip_prefix('+') {
            if !file.is_empty() && !skipped(&file) && added.len() < 2 << 20 { added.push_str(t) }
        }
    }
    look(&commit, &file, &mut added);
    let _ = child.kill();
    let _ = child.wait();
    if cut { job.note("history-cut", commits) }
    job.looked("secret.in-history");
    job.check()
}
fn skipped(file: &str) -> bool {
    file.split('/').any(|p| ["node_modules", "vendor", "dist", "third_party"].contains(&p)) || ["-lock.json", ".lock", ".min.js", ".map", ".svg", "go.sum"].iter().any(|e| file.ends_with(e))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn people_in_files() {
        let rules = |f: &str, t: &str| personal_in(f, t).into_iter().map(|f| (f.rule, f.severity)).collect::<Vec<_>>();
        assert_eq!(rules("data/a.csv", "kim,900101-1234568\nlee,4532-0151-1283-0366\n"), [("pii.resident".to_string(), Severity::High), ("pii.card".to_string(), Severity::High)]);
        assert_eq!(rules("test/a.csv", "kim,900101-1234568\n"), [("pii.resident".to_string(), Severity::Low)]);
        assert!(rules("a.js", "pay('4111-1111-1111-1111')").is_empty());
        let many: String = (0..40).map(|n| format!("p{n},010-1234-{n:04}\n")).collect();
        assert_eq!(rules("a.csv", &many).len(), 1);
        assert!(rules("a.rs", &many).is_empty());
        assert!(!personal_in("a.csv", "900101-1234568")[0].evidence.contains("1234568"));
    }
}
