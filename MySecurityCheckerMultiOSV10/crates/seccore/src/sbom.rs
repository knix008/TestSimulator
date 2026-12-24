//! The software a scan found as a CycloneDX 1.5 list (SBOM), with the known vulnerabilities in it.
use crate::model::{Asset, Finding, Severity};
use crate::scan::ecosystems::package_address;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

pub fn make(scan: &Value, assets: &[Asset], findings: &[Finding]) -> Value {
    let id = crate::util::random_bytes::<16>();
    let hex: String = id.iter().enumerate().map(|(n, b)| { let b = match n { 6 => b & 0x0f | 0x40, 8 => b & 0x3f | 0x80, _ => *b }; format!("{}{b:02x}", if matches!(n, 4 | 6 | 8 | 10) { "-" } else { "" }) }).collect();
    let time = scan["started"].as_i64().and_then(chrono::DateTime::from_timestamp_millis).map(|d| d.format("%Y-%m-%dT%H:%M:%SZ").to_string()).unwrap_or_default();
    let mut parts: BTreeMap<String, Value> = BTreeMap::new();
    // How a finding names a library → its entry.
    let mut names: BTreeMap<(String, String), BTreeSet<String>> = BTreeMap::new();
    for a in assets {
        let kind = match a.kind.as_str() { "library" | "package" => "library", "program" | "software" => "application", "system" => "operating-system", _ => continue };
        let (ecosystem, licence) = a.detail.split_once(" · ").unwrap_or((&a.detail, ""));
        let address = if kind == "library" { package_address(ecosystem, &a.name, &a.version) } else { None };
        let place = address.clone().unwrap_or_else(|| format!("{kind}:{}@{}", a.name, a.version));
        names.entry((a.name.clone(), a.version.clone())).or_default().insert(place.clone());
        let c = parts.entry(place.clone()).or_insert_with(|| {
            let mut c = json!({ "type": kind, "bom-ref": place, "name": a.name });
            if !a.version.is_empty() { c["version"] = json!(a.version) }
            if let Some(p) = &address { c["purl"] = json!(p) }
            if !licence.is_empty() { c["licenses"] = json!([if licence.contains(' ') { json!({ "expression": licence }) } else { json!({ "license": { "name": licence } }) }]) }
            c
        });
        if !a.location.is_empty() && kind == "library" {
            let at = json!({ "location": a.location });
            let list = &mut c["evidence"]["occurrences"];
            if !list.is_array() { *list = json!([]) }
            let l = list.as_array_mut().unwrap();
            if !l.contains(&at) { l.push(at) }
        }
    }
    let mut known: BTreeMap<String, Value> = BTreeMap::new();
    for f in findings {
        let Some(id) = f.ids.first() else { continue };
        let p = |k: &str| f.params.get(k).cloned().unwrap_or_default();
        let Some(places) = names.get(&(p("name"), p("version"))) else { continue };
        let v = known.entry(id.clone()).or_insert_with(|| {
            let mut v = json!({ "id": id, "ratings": [{ "severity": if f.severity == Severity::Info { "info" } else { f.severity.name() } }], "affects": [] });
            if let Some(s) = f.score { v["ratings"][0]["score"] = json!(s) }
            if let Some(n) = f.cwe.strip_prefix("CWE-").and_then(|n| n.parse::<u32>().ok()) { v["cwes"] = json!([n]) }
            if !f.title.is_empty() { v["description"] = json!(f.title) }
            if !p("fixed").is_empty() { v["recommendation"] = json!(format!("Update {} to {} or later", p("name"), p("fixed"))) }
            if let Some(r) = f.refs.first() { v["source"] = json!({ "name": f.source, "url": r }) }
            v
        });
        let l = v["affects"].as_array_mut().unwrap();
        for x in places { let r = json!({ "ref": x }); if !l.contains(&r) { l.push(r) } }
    }
    json!({
        "bomFormat": "CycloneDX", "specVersion": "1.5", "serialNumber": format!("urn:uuid:{hex}"), "version": 1,
        "metadata": { "timestamp": time, "tools": { "components": [{ "type": "application", "name": "MySecurityChecker", "version": env!("CARGO_PKG_VERSION") }] }, "component": { "type": "application", "bom-ref": "target", "name": scan["name"] } },
        "components": parts.into_values().collect::<Vec<_>>(), "vulnerabilities": known.into_values().collect::<Vec<_>>(),
    })
}
