//! What a scan is about and what it finds.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    #[default]
    Info,
    Low,
    Medium,
    High,
    Critical,
}

impl Severity {
    pub const ALL: [Severity; 5] = [Severity::Critical, Severity::High, Severity::Medium, Severity::Low, Severity::Info];
    pub fn name(self) -> &'static str {
        match self {
            Severity::Info => "info",
            Severity::Low => "low",
            Severity::Medium => "medium",
            Severity::High => "high",
            Severity::Critical => "critical",
        }
    }
    pub fn parse(s: &str) -> Option<Severity> {
        Some(match s.to_ascii_lowercase().as_str() {
            "info" | "informational" | "none" => Severity::Info,
            "low" => Severity::Low,
            "medium" | "moderate" => Severity::Medium,
            "high" | "important" => Severity::High,
            "critical" => Severity::Critical,
            _ => return None,
        })
    }
    /// The CVSS v3 and v4 rating scale.
    pub fn from_score(score: f64) -> Severity {
        match score {
            s if s >= 9.0 => Severity::Critical,
            s if s >= 7.0 => Severity::High,
            s if s >= 4.0 => Severity::Medium,
            s if s > 0.0 => Severity::Low,
            _ => Severity::Info,
        }
    }
}

/// How sure the check is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Confidence {
    /// A pattern that can also be harmless: look at it.
    Low,
    /// Judged by a version or an indirect sign.
    #[default]
    Medium,
    /// Seen directly.
    High,
}

/// One thing found. Its words come from the catalog (`rule`) with `params` filled in, so a report can
/// be written in either language later; `title` is set only when the words come from elsewhere
/// (a vulnerability database, an AI model).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Finding {
    pub id: i64,
    pub scan_id: i64,
    pub rule: String,
    pub severity: Severity,
    pub confidence: Confidence,
    pub score: Option<f64>,
    pub title: String,
    pub detail: String,
    /// host:port, a URL, a file with its line, or a setting of this computer.
    pub location: String,
    pub evidence: String,
    pub params: BTreeMap<String, String>,
    /// CVE and other identifiers.
    pub ids: Vec<String>,
    pub cwe: String,
    pub refs: Vec<String>,
    /// Listed as exploited in the wild (CISA KEV).
    pub kev: bool,
    /// The chance of being exploited in the next 30 days (EPSS), 0 to 1.
    pub epss: Option<f64>,
    /// The same finding in another scan has the same fingerprint.
    pub fingerprint: String,
    pub source: String,
    /// From the triage table: open, confirmed, false, accepted, fixed.
    pub status: String,
    pub note: String,
}

impl Finding {
    pub fn new(rule: &str, severity: Severity, location: impl Into<String>) -> Finding {
        Finding { rule: rule.into(), severity, location: location.into(), confidence: Confidence::High, ..Default::default() }
    }
    /// A finding with the severity the catalog gives this rule.
    pub fn of(rule: &str, location: impl Into<String>) -> Finding {
        let r = crate::catalog::rule(rule);
        debug_assert!(r.is_some(), "no such rule: {rule}");
        let mut f = Finding::new(rule, r.map(|r| r.severity).unwrap_or_default(), location);
        f.cwe = r.map(|r| r.cwe.clone()).unwrap_or_default();
        f
    }
    pub fn evidence(mut self, text: impl Into<String>) -> Finding {
        self.evidence = crate::util::clip(&text.into(), 2000);
        self
    }
    pub fn param(mut self, name: &str, value: impl ToString) -> Finding {
        self.params.insert(name.into(), value.to_string());
        self
    }
    pub fn confidence(mut self, c: Confidence) -> Finding {
        self.confidence = c;
        self
    }
    /// What makes it the same finding next time: not the line number, which moves with every edit.
    pub fn mark(&mut self) {
        use sha2::{Digest, Sha256};
        let place = self.params.get("file").cloned().unwrap_or_else(|| self.location.clone());
        let what = self.params.get("key").cloned().unwrap_or_default();
        let ids = self.ids.first().cloned().unwrap_or_default();
        let hash = Sha256::digest(format!("{}\n{place}\n{what}\n{ids}\n{}", self.rule, self.params.get("name").cloned().unwrap_or_default()));
        self.fingerprint = hash.iter().take(12).map(|b| format!("{b:02x}")).collect();
    }
}

/// Something seen on the way: a computer, an open port, a program, a package, a page.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Asset {
    pub kind: String,
    pub name: String,
    pub version: String,
    pub location: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Target {
    pub id: i64,
    pub name: String,
    /// host, network, web, source, database, cloud or image.
    pub kind: String,
    /// Addresses, a URL or a folder; empty for this computer.
    pub address: String,
    /// The user says they own the target or may test it.
    pub authorized: bool,
    pub options: Value,
    /// Hours between automatic scans; 0: only by hand.
    /// Hours between two checks; 0: never by itself, -1: as the settings say.
    pub every_hours: i64,
    pub last_scan: Option<i64>,
}

impl Target {
    pub fn flag(&self, name: &str, normal: bool) -> bool {
        self.options[name].as_bool().unwrap_or(normal)
    }
    pub fn number(&self, name: &str, normal: u64, low: u64, high: u64) -> u64 {
        self.options[name].as_u64().unwrap_or(normal).clamp(low, high)
    }
    pub fn text(&self, name: &str) -> &str {
        self.options[name].as_str().unwrap_or("")
    }
    /// Harmless test input may be sent only to a target the user may test.
    pub fn active(&self) -> bool {
        self.authorized && self.flag("active", false)
    }
}
