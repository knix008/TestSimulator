//! Which licences and which libraries the project does not want.
use super::Job;
use crate::model::Finding;
use crate::vulndb::Package;
use serde_json::Value;
use std::collections::BTreeMap;

/// Ecosystem, name and version → licence, where a list of libraries tells it.
pub type Licences = BTreeMap<(String, String, String), String>;

/// `kind`: package-lock, composer or bom (CycloneDX, SPDX).
pub fn licences(name: &str, text: &str) -> Licences {
    let mut out = Licences::new();
    let v: Value = if name.ends_with(".json") || name == "composer.lock" { serde_json::from_str(text).unwrap_or_default() } else { return out };
    let s = |v: &Value| v.as_str().unwrap_or("").to_string();
    let mut add = |e: &str, n: String, ver: String, l: String| if !l.is_empty() && !n.is_empty() { out.insert((e.into(), n, ver), l); };
    match name {
        "package-lock.json" | "npm-shrinkwrap.json" => for (at, p) in v["packages"].as_object().into_iter().flatten() {
            let Some((_, n)) = at.rsplit_once("node_modules/") else { continue };
            add("npm", p["name"].as_str().unwrap_or(n).into(), s(&p["version"]), p["license"].as_str().map(String::from).unwrap_or_else(|| s(&p["license"]["type"])));
        },
        "composer.lock" => for p in ["packages", "packages-dev"].iter().flat_map(|k| v[*k].as_array().into_iter().flatten()) {
            add("Packagist", s(&p["name"]), s(&p["version"]).trim_start_matches('v').into(), p["license"].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join(" OR "));
        },
        _ => {
            for c in v["components"].as_array().into_iter().flatten() {
                let Some((e, n, ver)) = super::ecosystems::package_url(c["purl"].as_str().unwrap_or("")) else { continue };
                let l: Vec<String> = c["licenses"].as_array().into_iter().flatten().map(|l| l["expression"].as_str().or(l["license"]["id"].as_str()).or(l["license"]["name"].as_str()).unwrap_or("").to_string()).filter(|l| !l.is_empty()).collect();
                add(e, n, ver, l.join(" AND "));
            }
            for p in v["packages"].as_array().into_iter().flatten() {
                let url = p["externalRefs"].as_array().into_iter().flatten().find(|r| r["referenceType"] == "purl").map(|r| s(&r["referenceLocator"])).unwrap_or_default();
                let Some((e, n, ver)) = super::ecosystems::package_url(&url) else { continue };
                let l = [&p["licenseConcluded"], &p["licenseDeclared"]].iter().filter_map(|l| l.as_str()).find(|l| *l != "NOASSERTION" && *l != "NONE").unwrap_or("").to_string();
                add(e, n, ver, l);
            }
        }
    }
    out
}

/// "GPL-3.0" stands for GPL-3.0-only and -or-later, "GPL" for every version; never for LGPL.
fn one(licence: &str, denied: &[String]) -> bool {
    let l = licence.trim().trim_matches(['(', ')']).trim().to_lowercase();
    denied.iter().any(|d| l == *d || l.strip_prefix(d.as_str()).is_some_and(|r| r.starts_with(['-', '+', ' ', 'v'])))
}
/// Whether no choice is left that the project accepts. The expression is read without nesting:
/// "(MIT OR GPL-2.0) AND BSD" counts as a choice between "MIT" and "GPL-2.0 AND BSD".
pub fn denied(expression: &str, list: &[String]) -> bool {
    !expression.is_empty() && !list.is_empty() && split(expression, " or ").iter().all(|a| split(a, " and ").iter().any(|p| one(split(p, " with ")[0].as_str(), list)))
}
fn split(text: &str, word: &str) -> Vec<String> {
    text.to_lowercase().replace('/', if word == " or " { " or " } else { "/" }).split(word).map(String::from).collect()
}
fn words(text: &str) -> Vec<String> {
    text.split([',', '\n', ';']).map(|w| w.trim().to_lowercase()).filter(|w| !w.is_empty()).collect()
}
/// "event-stream", "lodash@4.17.20", "@old/*": a name, perhaps with a version.
fn named(p: &Package, wanted: &str) -> bool {
    let (name, version) = match wanted.rfind('@').filter(|n| *n > 0) { Some(n) => (&wanted[..n], &wanted[n + 1..]), None => (wanted, "") };
    let n = p.name.to_lowercase();
    let same = match name.strip_suffix('*') { Some(b) => n.starts_with(b), None => n == name };
    same && (version.is_empty() || p.version == version)
}

pub fn judge(job: &Job, list: &[Package], licences: &Licences) {
    let (no, out) = (words(job.target.text("denyLicenses")), words(job.target.text("denyPackages")));
    if !no.is_empty() {
        job.looked("lib.license-denied");
        let mut unknown = 0;
        for p in list {
            match licences.get(&(p.ecosystem.clone(), p.name.clone(), p.version.clone())) {
                Some(l) if denied(l, &no) => job.add(Finding::of("lib.license-denied", &p.file).param("file", &p.file).param("name", &p.name).param("version", &p.version).param("license", l).evidence(format!("{} {}: {l}", p.name, p.version))),
                Some(_) => {}
                None => unknown += 1,
            }
        }
        if unknown > 0 { job.note("license-unknown", unknown) }
    }
    if !out.is_empty() {
        job.looked("lib.package-denied");
        for p in list.iter().filter(|p| out.iter().any(|w| named(p, w))) { job.add(Finding::of("lib.package-denied", &p.file).param("file", &p.file).param("name", &p.name).param("version", &p.version).evidence(format!("{} {}", p.name, p.version))) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn licences_are_weighed() {
        let no = words("GPL-3.0, AGPL");
        for (l, bad) in [("MIT", false), ("GPL-3.0-only", true), ("GPL-3.0-or-later", true), ("GPL-2.0", false), ("LGPL-3.0", false), ("AGPL-3.0", true), ("MIT OR GPL-3.0", false), ("(MIT AND GPL-3.0)", true), ("AGPL-3.0 OR GPL-3.0", true), ("GPL-3.0 WITH GCC-exception-3.1", true), ("MIT/GPL-3.0", false), ("", false)] { assert_eq!(denied(l, &no), bad, "{l}") }
    }
    #[test]
    fn licences_are_read() {
        let l = licences("package-lock.json", r#"{"packages":{"":{},"node_modules/a":{"version":"1.0.0","license":"MIT"},"node_modules/b":{"version":"2.0.0"}}}"#);
        assert_eq!(l.len(), 1);
        assert_eq!(licences("composer.lock", r#"{"packages":[{"name":"x/y","version":"v1.2","license":["MIT","GPL-3.0"]}]}"#).into_iter().next().unwrap(), (("Packagist".into(), "x/y".into(), "1.2".into()), "MIT OR GPL-3.0".into()));
        assert_eq!(licences("bom.json", r#"{"components":[{"purl":"pkg:npm/a@1","licenses":[{"license":{"id":"MIT"}}]}]}"#).values().next().unwrap(), "MIT");
    }
    #[test]
    fn libraries_by_name() {
        let p = Package { ecosystem: "npm".into(), name: "@old/x".into(), version: "1.0.0".into(), file: "f".into() };
        assert!(named(&p, "@old/*") && named(&p, "@old/x") && named(&p, "@old/x@1.0.0") && !named(&p, "@old/x@2.0.0") && !named(&p, "x"));
    }
}
