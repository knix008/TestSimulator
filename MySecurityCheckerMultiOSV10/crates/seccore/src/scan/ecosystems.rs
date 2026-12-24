//! Lists of libraries of further languages, and ready-made lists (CycloneDX, SPDX).
use regex::Regex;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::OnceLock;

macro_rules! re {
    ($t:expr) => {{
        static R: OnceLock<Regex> = OnceLock::new();
        R.get_or_init(|| Regex::new($t).unwrap())
    }};
}

/// `add`: ecosystem, name, version.
pub fn read(name: &str, text: &str, add: &mut dyn FnMut(&str, &str, &str)) {
    let json = || serde_json::from_str::<Value>(text).unwrap_or_default();
    let s = |v: &Value| v.as_str().unwrap_or("").to_string();
    match name {
        "workflow" => for c in re!(r#"(?m)^\s*-?\s*uses:\s*["']?([\w.-]+/[\w.-]+)(?:/[\w./-]+)?@v?(\d+(?:\.\d+)+)["']?(?:\s|$)"#).captures_iter(text) { add("GitHub Actions", &c[1], &c[2]) },
        "mix.lock" => for c in re!(r#"(?m)^\s*"([^"]+)":\s*\{:hex,\s*:\w+,\s*"([^"]+)""#).captures_iter(text) { add("Hex", &c[1], &c[2]) },
        "pubspec.lock" => {
            let mut current = String::new();
            for l in text.lines() {
                if let Some(c) = re!(r"^  ([\w]+):\s*$").captures(l) { current = c[1].into() }
                if let Some(c) = re!(r#"^    version:\s*"?([^"\s]+)"#).captures(l) { add("Pub", &current, &c[1]) }
            }
        }
        "Package.resolved" => {
            let v = json();
            for p in v["pins"].as_array().or(v["object"]["pins"].as_array()).into_iter().flatten() {
                let url = p["location"].as_str().or(p["repositoryURL"].as_str()).unwrap_or("");
                add("SwiftURL", url.trim_start_matches("https://").trim_end_matches(".git"), &s(&p["state"]["version"]));
            }
        }
        // Not strict JSON: it may end lists with a comma.
        "bun.lock" => for c in re!(r#"(?m)^\s*"[^"\n]+":\s*\["((?:@[^@/"]+/)?[^@"]+)@(\d[^"]*)""#).captures_iter(text) { add("npm", &c[1], &c[2]) },
        "deno.lock" => for k in json()["npm"].as_object().into_iter().flatten().map(|p| p.0) {
            if let Some((n, v)) = k.rsplit_once('@').filter(|_| !k.contains('_')).or_else(|| k.split('_').next()?.rsplit_once('@')) { add("npm", n, v) }
        },
        "conan.lock" => for r in json()["requires"].as_array().into_iter().flatten().filter_map(|r| r.as_str()) {
            if let Some((n, v)) = r.split(['#', '%', '@']).next().and_then(|r| r.split_once('/')) { add("ConanCenter", n, v) }
        },
        "renv.lock" => for p in json()["Packages"].as_object().into_iter().flatten().map(|p| p.1) { if s(&p["Source"]) != "Bioconductor" { add("CRAN", &s(&p["Package"]), &s(&p["Version"])) } },
        "pyproject.toml" => for c in re!(r#"["']([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*==\s*([\w.!+-]+)[^"']*["']"#).captures_iter(text) { add("PyPI", &c[1], &c[2]) },
        "libs.versions.toml" => {
            let t: toml::Value = toml::from_str(text).unwrap_or(toml::Value::Boolean(false));
            let get = |v: &toml::Value, k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
            for l in t.get("libraries").and_then(|l| l.as_table()).into_iter().flatten().map(|l| l.1) {
                if let Some([g, a, v]) = l.as_str().map(|l| l.split(':').collect::<Vec<_>>()).and_then(|p| <[&str; 3]>::try_from(p).ok()) { add("Maven", &format!("{g}:{a}"), v); continue }
                let module = if get(l, "module").is_empty() { format!("{}:{}", get(l, "group"), get(l, "name")) } else { get(l, "module") };
                let v = l.get("version").map(|v| match v.as_str() { Some(v) => v.to_string(), None => t.get("versions").map(|x| get(x, &get(v, "ref"))).unwrap_or_default() }).unwrap_or_default();
                if module.len() > 1 { add("Maven", &module, &v) }
            }
        }
        "build.gradle" | "build.gradle.kts" => for c in re!(r#"(?m)^\s*(?:\w*(?:[iI]mplementation|[aA]pi|[cC]ompile|[rR]untime|[cC]ompileOnly|[rR]untimeOnly|kapt|ksp|classpath))\s*\(?\s*["']([\w.-]+:[\w.-]+):(\d[\w.-]*)["']"#).captures_iter(text) { add("Maven", &c[1], &c[2]) },
        _ => {
            let v = json();
            let own = |p: &str, add: &mut dyn FnMut(&str, &str, &str)| if let Some((e, n, v)) = package_url(p) { add(e, &n, &v) };
            for c in v["components"].as_array().into_iter().flatten() { own(c["purl"].as_str().unwrap_or(""), add) }
            for r in v["packages"].as_array().into_iter().flatten().flat_map(|p| p["externalRefs"].as_array().into_iter().flatten()) { if r["referenceType"] == "purl" { own(r["referenceLocator"].as_str().unwrap_or(""), add) } }
        }
    }
}
/// pkg:npm/%40scope/name@1.2.3 → ecosystem, name, version.
pub fn package_url(p: &str) -> Option<(&'static str, String, String)> {
    let p = p.strip_prefix("pkg:")?.split(['?', '#']).next()?.replace("%40", "@").replace("%2F", "/").replace("%2B", "+");
    let (kind, rest) = p.split_once('/')?;
    let (name, version) = rest.rsplit_once('@').filter(|(n, _)| !n.is_empty())?;
    let (eco, name) = match kind {
        "npm" => ("npm", name.to_string()), "pypi" => ("PyPI", name.to_string()), "cargo" => ("crates.io", name.to_string()), "golang" => ("Go", name.to_string()), "nuget" => ("NuGet", name.to_string()),
        "maven" => ("Maven", name.replacen('/', ":", 1)), "composer" => ("Packagist", name.to_string()), "gem" => ("RubyGems", name.to_string()), "hex" => ("Hex", name.to_string()), "pub" => ("Pub", name.to_string()), "cran" => ("CRAN", name.to_string()), "conan" => ("ConanCenter", name.to_string()),
        _ => return None,
    };
    Some((eco, name, HashMap::from([("Go", version.trim_start_matches('v'))]).get(eco).copied().unwrap_or(version).to_string()))
}

/// The other way round: how a package is written in a list of components. None: a kind without such an address.
pub fn package_address(ecosystem: &str, name: &str, version: &str) -> Option<String> {
    let clean = |t: &str| t.chars().map(|c| if c.is_ascii_alphanumeric() || "-._~/".contains(c) { c.to_string() } else { crate::vulndb::encode(&c.to_string()) }).collect::<String>();
    let name = match ecosystem { "Maven" => name.replacen(':', "/", 1), "PyPI" => name.to_lowercase().replace('_', "-"), _ => name.to_string() };
    let kind = match ecosystem {
        "npm" => "npm/", "PyPI" => "pypi/", "crates.io" => "cargo/", "Go" => "golang/", "NuGet" => "nuget/", "Maven" => "maven/", "Packagist" => "composer/", "RubyGems" => "gem/", "Hex" => "hex/", "Pub" => "pub/", "CRAN" => "cran/", "ConanCenter" => "conan/", "GitHub Actions" => "github/",
        e if e.starts_with("Debian") => "deb/debian/", e if e.starts_with("Ubuntu") => "deb/ubuntu/", e if e.starts_with("Alpine") => "apk/alpine/", e if e.starts_with("Red Hat") => "rpm/redhat/", e if e.starts_with("Rocky") => "rpm/rocky/", e if e.starts_with("Alma") => "rpm/almalinux/",
        _ => return None,
    };
    // A version of a Go module is written with its v.
    let version = if ecosystem == "Go" && name != "stdlib" { format!("v{version}") } else { version.to_string() };
    Some(format!("pkg:{kind}{}{}{}", clean(&name), if version.is_empty() { "" } else { "@" }, clean(&version)))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn one(name: &str, text: &str) -> Vec<String> {
        let mut l = vec![];
        read(name, text, &mut |e, n, v| l.push(format!("{e} {n} {v}")));
        l
    }
    #[test]
    fn addresses_go_both_ways() {
        for (e, n, v) in [("npm", "@s/a", "1.0.0"), ("PyPI", "django", "3.2.1"), ("Maven", "org.a:b", "1.0"), ("Go", "golang.org/x/net", "0.1.0"), ("crates.io", "time", "0.1.43"), ("NuGet", "Newtonsoft.Json", "12.0.1"), ("Packagist", "x/y", "1.2+3")] {
            let p = package_address(e, n, v).unwrap();
            assert_eq!(package_url(&p), Some((e, n.to_string(), v.to_string())), "{p}");
        }
        assert_eq!(package_address("Debian:12", "openssl", "3.0.1-1").unwrap(), "pkg:deb/debian/openssl@3.0.1-1");
    }
    #[test]
    fn further_lists() {
        assert_eq!(one("workflow", "steps:\n  - uses: tj-actions/changed-files@v44.0.1\n  - uses: actions/checkout@v4\n"), ["GitHub Actions tj-actions/changed-files 44.0.1"]);
        assert_eq!(one("mix.lock", "%{\n  \"plug\": {:hex, :plug, \"1.3.0\", \"abc\", [:mix], [], \"hexpm\"},\n}"), ["Hex plug 1.3.0"]);
        assert_eq!(one("pubspec.lock", "packages:\n  http:\n    dependency: \"direct main\"\n    description:\n      name: http\n    version: \"0.13.0\"\nsdks:\n  dart: \">=2\"\n"), ["Pub http 0.13.0"]);
        assert_eq!(one("Package.resolved", r#"{"pins":[{"location":"https://github.com/vapor/vapor.git","state":{"version":"4.0.0"}}],"version":2}"#), ["SwiftURL github.com/vapor/vapor 4.0.0"]);
        assert_eq!(one("bun.lock", "{\n \"packages\": {\n  \"@s/a\": [\"@s/a@1.0.0\", \"\", {}],\n  \"b\": [\"b@2.0.0\", \"\", {}],\n }\n}"), ["npm @s/a 1.0.0", "npm b 2.0.0"]);
        assert_eq!(one("deno.lock", r#"{"npm":{"@s/a@1.0.0":{},"b@2.0.0_react@18.0.0":{}}}"#), ["npm @s/a 1.0.0", "npm b 2.0.0"]);
        assert_eq!(one("conan.lock", r#"{"requires":["zlib/1.2.11#abc%123"]}"#), ["ConanCenter zlib 1.2.11"]);
        assert_eq!(one("renv.lock", r#"{"Packages":{"a":{"Package":"commonmark","Version":"1.7","Source":"Repository"}}}"#), ["CRAN commonmark 1.7"]);
        assert_eq!(one("pyproject.toml", "dependencies = [\"django==3.2.1\", \"flask>=2\", 'a[b]==1.0; python_version>\"3\"']"), ["PyPI django 3.2.1", "PyPI a 1.0"]);
        assert_eq!(one("libs.versions.toml", "[versions]\nl = \"2.14.1\"\n[libraries]\nlog = { module = \"a.b:log\", version.ref = \"l\" }\nx = { group = \"g\", name = \"n\", version = \"1.0\" }\ny = \"q:r:3\"\n").len(), 3);
        assert_eq!(one("build.gradle", "dependencies {\n  implementation 'a.b:c:1.2.3'\n  testImplementation(\"d:e:4\")\n}"), ["Maven a.b:c 1.2.3", "Maven d:e 4"]);
        assert_eq!(one("bom.json", r#"{"components":[{"purl":"pkg:maven/org.a/b@1.0?type=jar"},{"purl":"pkg:npm/%40s/x@2.0"}]}"#), ["Maven org.a:b 1.0", "npm @s/x 2.0"]);
        assert_eq!(one("a.spdx.json", r#"{"packages":[{"externalRefs":[{"referenceType":"purl","referenceLocator":"pkg:golang/golang.org/x/net@v0.1.0"}]}]}"#), ["Go golang.org/x/net 0.1.0"]);
    }
}
