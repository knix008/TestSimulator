//! Whether the project's own code calls a vulnerable library: a version alone says only that it is there.
//! Nothing is run and nothing is tried out; the imports are read.
use crate::model::{Confidence, Finding};
use regex::Regex;
use std::collections::BTreeMap;
use std::sync::OnceLock;

/// (kind of file, name imported) → where first.
pub type Uses = BTreeMap<(&'static str, String), String>;

fn patterns() -> &'static [(&'static str, Regex)] {
    static P: OnceLock<Vec<(&'static str, Regex)>> = OnceLock::new();
    P.get_or_init(|| [
        ("js", r#"(?:\bfrom|\bimport|\bimport\s*\(|\brequire\s*\()\s*['"]([^'"./][^'"]*)['"]"#),
        ("py", r"^\s*(?:from\s+([A-Za-z_][\w.]*)\s+import\b|import\s+([A-Za-z_][\w., ]*))"),
        ("go", r#"^\s*(?:import\s+)?(?:[\w.]+\s+)?"([\w-]+(?:\.[\w-]+)+/[^"\s]+)"\s*(?://.*)?$"#),
        ("rs", r"(?:\buse\s+|\bextern\s+crate\s+|(?:^|[^\w:]))([a-z_][a-z0-9_]*)(?:::|\s*;)"),
        ("java", r"^\s*import\s+(?:static\s+)?([a-z][\w.]+)"),
        ("rb", r#"^\s*require\s*\(?\s*['"]([^'"]+)['"]"#),
        ("cs", r"^\s*(?:global\s+)?using\s+(?:static\s+)?([A-Z][\w.]*)\s*;"),
    ].into_iter().map(|(k, r)| (k, Regex::new(r).expect("a fixed pattern"))).collect())
}
/// Kotlin imports as Java does.
fn family(kind: &str) -> &str {
    if kind == "kt" { "java" } else { kind }
}
/// The imports of one file.
pub fn read(kind: &str, rel: &str, text: &str, uses: &mut Uses) {
    let Some((k, r)) = patterns().iter().find(|p| p.0 == family(kind)) else { return };
    for (n, l) in text.lines().enumerate().filter(|l| l.1.len() < 2000) {
        for c in r.captures_iter(l) {
            let whole = c.get(1).or(c.get(2)).map(|m| m.as_str()).unwrap_or("");
            for name in whole.split(',') {
                let name = name.split(" as ").next().unwrap_or("").trim();
                let name = match *k {
                    "js" => name.splitn(3, '/').take(if name.starts_with('@') { 2 } else { 1 }).collect::<Vec<_>>().join("/"),
                    "py" => name.split('.').next().unwrap_or("").to_lowercase(),
                    _ => name.to_string(),
                };
                if !name.is_empty() { uses.entry((k, name)).or_insert_with(|| format!("{rel}:{}", n + 1)); }
            }
        }
    }
}

/// Packages whose module has another name.
const OTHER: &[(&str, &[&str])] = &[("pyyaml", &["yaml"]), ("pillow", &["pil"]), ("beautifulsoup4", &["bs4"]), ("scikit-learn", &["sklearn"]), ("opencv-python", &["cv2"]), ("python-dateutil", &["dateutil"]), ("pyjwt", &["jwt"]), ("pycryptodome", &["crypto"]), ("pycrypto", &["crypto"]), ("python-jose", &["jose"]), ("mysqlclient", &["mysqldb"]), ("psycopg2-binary", &["psycopg2"]), ("pymupdf", &["fitz"]), ("protobuf", &["google"]), ("djangorestframework", &["rest_framework"]), ("python-multipart", &["multipart", "python_multipart"]), ("pyopenssl", &["openssl"]), ("gitpython", &["git"]), ("setuptools", &["setuptools", "pkg_resources"]), ("ruamel-yaml", &["ruamel"]), ("python-dotenv", &["dotenv"]), ("attrs", &["attr", "attrs"]), ("msgpack-python", &["msgpack"])];

/// Where the code calls it: Some(Some(place)), Some(None) for nowhere, None when that cannot be told.
fn place<'a>(ecosystem: &str, name: &str, uses: &'a Uses) -> Option<Option<&'a String>> {
    let any = |k: &str| uses.keys().any(|u| u.0 == k);
    let one = |k: &'static str, n: &str| uses.get(&(k, n.to_string()));
    let below = |k: &str, n: &str, cut: char| uses.iter().find(|(u, _)| u.0 == k && (u.1 == n || u.1.strip_prefix(n).is_some_and(|r| r.starts_with(cut)))).map(|x| x.1);
    match ecosystem {
        "npm" if any("js") => Some(one("js", name)),
        "PyPI" if any("py") => {
            let plain = name.to_lowercase().replace(['_', '.'], "-");
            Some(match OTHER.iter().find(|o| o.0 == plain) { Some(o) => o.1.iter().find_map(|m| one("py", m)), None => one("py", &plain.replace('-', "_")) })
        }
        // The language's own library is always there.
        "Go" if any("go") && name != "stdlib" => Some(below("go", name, '/')),
        "crates.io" if any("rs") => Some(one("rs", &name.replace('-', "_"))),
        "RubyGems" if any("rb") => Some(below("rb", name, '/').or_else(|| below("rb", &name.replace('-', "/"), '/'))),
        "NuGet" if any("cs") => Some(below("cs", name, '.')),
        "Maven" if any("java") => {
            let (group, artifact) = name.split_once(':')?;
            // Many artifacts share a group: only the group's own name can be recognised for sure.
            let found = below("java", group, '.').or_else(|| below("java", &format!("{group}.{}", artifact.replace('-', ".")), '.'));
            found.map(Some)
        }
        _ => None,
    }
}
/// Notes with each vulnerable library whether the code calls it, and how sure the finding is with that.
pub fn weigh(found: &mut [Finding], uses: &Uses) {
    for f in found.iter_mut().filter(|f| f.rule == "vuln.package") {
        let (Some(eco), Some(name)) = (f.params.get("ecosystem"), f.params.get("name")) else { continue };
        let Some(at) = place(eco, name, uses) else { continue };
        f.confidence = if at.is_some() { Confidence::High } else { Confidence::Low };
        f.params.insert("use".into(), at.cloned().unwrap_or_else(|| "-".into()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_the_code_calls() {
        let mut u = Uses::new();
        read("js", "a.ts", "import x from 'lodash/get';\nimport '@scope/one/deep';\nconst r = require(\"minimist\"); import('./own');", &mut u);
        read("py", "a.py", "import os, yaml as y\nfrom PIL.Image import open\nimported = 1", &mut u);
        read("go", "a.go", "import (\n\t\"fmt\"\n\tgw \"github.com/gorilla/websocket/v2\"\n)", &mut u);
        read("rs", "a.rs", "use serde_json::Value;\nlet a = time::now();", &mut u);
        read("kt", "a.kt", "import org.yaml.snakeyaml.Yaml", &mut u);
        let at = |e: &str, n: &str| place(e, n, &u).map(|p| p.map(String::as_str));
        assert_eq!(at("npm", "lodash"), Some(Some("a.ts:1")));
        assert_eq!((at("npm", "@scope/one"), at("npm", "minimist"), at("npm", "own"), at("npm", "express")), (Some(Some("a.ts:2")), Some(Some("a.ts:3")), Some(None), Some(None)));
        assert_eq!((at("PyPI", "PyYAML"), at("PyPI", "Pillow"), at("PyPI", "Django")), (Some(Some("a.py:1")), Some(Some("a.py:2")), Some(None)));
        assert_eq!((at("Go", "github.com/gorilla/websocket"), at("Go", "github.com/gorilla/web"), at("Go", "stdlib")), (Some(Some("a.go:3")), Some(None), None));
        assert_eq!((at("crates.io", "serde-json"), at("crates.io", "time")), (Some(Some("a.rs:1")), Some(Some("a.rs:2"))));
        // Not seen in Java proves nothing; without code nothing is said.
        assert_eq!((at("Maven", "org.yaml:snakeyaml"), at("Maven", "a.b:c"), at("RubyGems", "rack")), (Some(Some("a.kt:1")), None, None));
    }
    #[test]
    fn it_changes_how_sure_the_finding_is() {
        let mut u = Uses::new();
        read("js", "a.js", "require('lodash')", &mut u);
        let one = |n: &str| Finding::of("vuln.package", "package-lock.json").param("ecosystem", "npm").param("name", n);
        let mut l = vec![one("lodash"), one("minimist")];
        weigh(&mut l, &u);
        assert_eq!((l[0].confidence, l[0].params["use"].as_str()), (Confidence::High, "a.js:1"));
        assert_eq!((l[1].confidence, l[1].params["use"].as_str()), (Confidence::Low, "-"));
    }
}
