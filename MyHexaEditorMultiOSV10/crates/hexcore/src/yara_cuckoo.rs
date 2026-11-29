//! The `cuckoo` module of the YARA engine (src/yara.rs): questions about a Cuckoo Sandbox behaviour report (the JSON
//! `report.json`), the module data the scan is given (`cuckoo` argument), as libyara's modules/cuckoo/cuckoo.c answers
//! them:
//!   network.dns_lookup(/re/)       network.dns[] entries with text "ip" and "hostname": the hostname matches
//!   network.http_request(/re/)     network.http[] entries with text "uri" and "method": GET or POST (any case), uri matches
//!   network.http_get / http_post   the same for GET only / POST only
//!   network.http_user_agent(/re/)  network.http[] entries with a text "user-agent" that matches
//!   network.host(/re/)             network.hosts[] texts that match
//!   network.tcp(/re/, port)        network.tcp[] entries with text "dst" and integer "dport": dst matches, dport == port
//!   network.udp(/re/, port)        network.udp[] likewise
//!   registry.key_access(/re/)      behavior.summary.keys[] texts that match
//!   filesystem.file_access(/re/)   behavior.summary.files[] texts that match
//!   sync.mutex(/re/)               behavior.summary.mutexes[] texts that match
//! Each returns 1 or 0. Without a report (or a missing / wrongly typed part) the answer is 0, as in libyara. A regular
//! expression "matches" when it finds a non-empty match (libyara tests yr_re_match(…) > 0, the matched length).
use super::{bv, Val};
use regex::bytes::Regex;
use serde_json::Value;

/// The parsed report: Ok(report), or the reason it is not valid JSON.
pub fn parse(text: &str) -> Result<Value, String> {
    let v: Value = serde_json::from_str(text).map_err(|e| format!("the Cuckoo report is not valid JSON: {e}"))?;
    if v.is_object() {
        Ok(v)
    } else {
        Err("the Cuckoo report must be a JSON object".into())
    }
}

/// A non-empty match of `re` in `text` (libyara: yr_re_match(…) > 0).
fn hit(re: &Regex, text: &str) -> bool {
    re.find(text.as_bytes()).is_some_and(|m| m.end() > m.start())
}

/// The elements of the array `report[a][b]…` (none when a part is missing or not an array).
fn array<'v>(report: Option<&'v Value>, path: &[&str]) -> &'v [Value] {
    let mut v = report;
    for k in path {
        v = v.and_then(|x| x.get(k));
    }
    v.and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

/// Text field `k` of an object (json_unpack "s:s": present and a string).
fn text<'v>(v: &'v Value, k: &str) -> Option<&'v str> {
    v.get(k).and_then(Value::as_str)
}

/// Any text element of `items` matching `re` (non-texts are skipped).
fn any_text(items: &[Value], re: &Regex) -> bool {
    items.iter().filter_map(Value::as_str).any(|s| hit(re, s))
}

fn http(report: Option<&Value>, re: &Regex, get: bool, post: bool) -> bool {
    array(report, &["network", "http"]).iter().any(|h| match (text(h, "uri"), text(h, "method")) {
        (Some(uri), Some(method)) => {
            ((get && method.eq_ignore_ascii_case("get")) || (post && method.eq_ignore_ascii_case("post"))) && hit(re, uri)
        }
        _ => false,
    })
}

fn traffic(report: Option<&Value>, proto: &str, re: &Regex, port: i64) -> bool {
    array(report, &["network", proto]).iter().any(|c| match (text(c, "dst"), c.get("dport").and_then(Value::as_i64)) {
        (Some(dst), Some(dport)) => dport == port && hit(re, dst),
        _ => false,
    })
}

/// A cuckoo function (`f` without the module name, e.g. "network.dns_lookup") on the report, if any.
pub fn call(report: Option<&Value>, f: &str, a: &[Val]) -> Val {
    use Val::*;
    match (f, a) {
        ("network.dns_lookup", [Re(re)]) => bv(array(report, &["network", "dns"])
            .iter()
            .any(|d| text(d, "ip").is_some() && text(d, "hostname").is_some_and(|h| hit(re, h)))),
        ("network.http_request", [Re(re)]) => bv(http(report, re, true, true)),
        ("network.http_get", [Re(re)]) => bv(http(report, re, true, false)),
        ("network.http_post", [Re(re)]) => bv(http(report, re, false, true)),
        ("network.http_user_agent", [Re(re)]) => {
            bv(array(report, &["network", "http"]).iter().any(|h| text(h, "user-agent").is_some_and(|u| hit(re, u))))
        }
        ("network.host", [Re(re)]) => bv(any_text(array(report, &["network", "hosts"]), re)),
        ("network.tcp", [Re(re), Int(port)]) => bv(traffic(report, "tcp", re, *port)),
        ("network.udp", [Re(re), Int(port)]) => bv(traffic(report, "udp", re, *port)),
        ("registry.key_access", [Re(re)]) => bv(any_text(array(report, &["behavior", "summary", "keys"]), re)),
        ("filesystem.file_access", [Re(re)]) => bv(any_text(array(report, &["behavior", "summary", "files"]), re)),
        ("sync.mutex", [Re(re)]) => bv(any_text(array(report, &["behavior", "summary", "mutexes"]), re)),
        _ => Undef,
    }
}

#[cfg(test)]
mod tests {
    use crate::util::no_progress;
    use serde_json::{json, Value};

    const REPORT: &str = r#"{
      "network": {
        "dns": [ { "request": "x", "hostname": "only-hostname.example" }, { "ip": "203.0.113.7", "hostname": "c2.evil.example" } ],
        "http": [
          { "uri": "http://c2.evil.example/gate.php", "method": "POST", "user-agent": "EvilBot/1.0" },
          { "uri": "http://cdn.example/payload.bin", "method": "get" },
          { "uri": "http://put.example/upload", "method": "PUT", "user-agent": "Uploader" }
        ],
        "hosts": [ "203.0.113.7", 42, "198.51.100.9" ],
        "tcp": [ { "dst": "203.0.113.7", "dport": 443 }, { "dst": "192.0.2.1", "dport": "80" } ],
        "udp": [ { "dst": "198.51.100.53", "dport": 53 } ]
      },
      "behavior": { "summary": {
        "keys": [ "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\\evil" ],
        "files": [ "C:\\Users\\me\\AppData\\Roaming\\evil.exe", null ],
        "mutexes": [ "Global\\EvilMutex_42" ]
      } }
    }"#;

    fn scan(rules: &str, report: Option<&str>) -> Value {
        let mut args = json!({ "rules": rules });
        if let Some(r) = report {
            args["cuckoo"] = json!(r);
        }
        super::super::scan(&vec![0u8; 16], &args, &mut no_progress()).unwrap()
    }

    /// The indexes of the conditions that are true on `report` (one rule each, no errors).
    fn truths(report: Option<&str>, conditions: &[&str]) -> Vec<usize> {
        let mut text = String::from("import \"cuckoo\"");
        for (i, c) in conditions.iter().enumerate() {
            text.push_str(&format!("\nrule c{i} {{ condition: {c} }}"));
        }
        let r = scan(&text, report);
        assert_eq!(r["errors"], json!([]), "{r}");
        r["matches"].as_array().unwrap().iter().map(|m| m["rule"].as_str().unwrap()[1..].parse().unwrap()).collect()
    }

    /// Pairs of (true, false) conditions for every cuckoo function.
    const CASES: &[(&str, &str)] = &[
        (r"cuckoo.network.dns_lookup(/evil\.example/)", r"cuckoo.network.dns_lookup(/only-hostname/)"),
        (r"cuckoo.network.dns_lookup(/^C2\./i)", r"cuckoo.network.dns_lookup(/good\.example/)"),
        (r"cuckoo.network.http_request(/gate\.php/)", r"cuckoo.network.http_request(/upload/)"),
        (r"cuckoo.network.http_request(/payload/)", r"cuckoo.network.http_request(/nothing/)"),
        (r"cuckoo.network.http_get(/payload\.bin$/)", r"cuckoo.network.http_get(/gate\.php/)"),
        (r"cuckoo.network.http_post(/gate\.php/)", r"cuckoo.network.http_post(/payload/)"),
        (r"cuckoo.network.http_user_agent(/EvilBot/)", r"cuckoo.network.http_user_agent(/Mozilla/)"),
        (r"cuckoo.network.http_user_agent(/^Uploader$/)", r"cuckoo.network.http_user_agent(/x*/)"),
        (r"cuckoo.network.host(/^198\.51\.100\.9$/)", r"cuckoo.network.host(/^42$/)"),
        (r"cuckoo.network.tcp(/203\.0\.113\.7/, 443)", r"cuckoo.network.tcp(/203\.0\.113\.7/, 80)"),
        (r"cuckoo.network.tcp(/203\./, 400 + 43)", r"cuckoo.network.tcp(/192\.0\.2\.1/, 80)"),
        (r"cuckoo.network.udp(/198\.51\.100\.53/, 53)", r"cuckoo.network.udp(/203\.0\.113\.7/, 443)"),
        (r"cuckoo.registry.key_access(/\\currentversion\\run\\/i)", r"cuckoo.registry.key_access(/RunOnce/)"),
        (r"cuckoo.filesystem.file_access(/\\evil\.exe$/)", r"cuckoo.filesystem.file_access(/\.dll$/)"),
        (r"cuckoo.sync.mutex(/EvilMutex_\d+/)", r"cuckoo.sync.mutex(/GoodMutex/)"),
    ];

    #[test]
    fn cuckoo_functions_true_and_false() {
        let conditions: Vec<&str> = CASES.iter().flat_map(|c| [c.0, c.1]).collect();
        let expected: Vec<usize> = (0..CASES.len()).map(|i| 2 * i).collect();
        assert_eq!(truths(Some(REPORT), &conditions), expected);
        // combined, negated and used with other rules
        let r = scan(
            r#"import "cuckoo"
               rule beacon { condition: cuckoo.network.dns_lookup(/c2/) and cuckoo.network.http_post(/gate/) and not cuckoo.sync.mutex(/nope/) }
               rule after { condition: beacon and cuckoo.network.udp(/./, 53) }"#,
            Some(REPORT),
        );
        let names: Vec<&str> = r["matches"].as_array().unwrap().iter().map(|m| m["rule"].as_str().unwrap()).collect();
        assert_eq!(names, vec!["beacon", "after"]);
    }

    #[test]
    fn cuckoo_without_report_is_false() {
        let conditions: Vec<&str> = CASES.iter().map(|c| c.0).collect();
        assert_eq!(truths(None, &conditions), Vec::<usize>::new());
        assert_eq!(truths(Some("  "), &conditions), Vec::<usize>::new());
        // defined 0 (libyara), so `not` is true
        assert_eq!(truths(None, &["not cuckoo.network.host(/./)", "defined cuckoo.sync.mutex(/./)"]), vec![0, 1]);
        // a report without the parts, or with parts of other types
        let odd = r#"{ "network": { "dns": {}, "http": "x", "hosts": [ { "ip": "1.2.3.4" } ] }, "behavior": { "summary": [] } }"#;
        assert_eq!(truths(Some("{}"), &conditions), Vec::<usize>::new());
        assert_eq!(truths(Some(odd), &conditions), Vec::<usize>::new());
    }

    #[test]
    fn cuckoo_errors() {
        // a report that is not JSON (or not an object): an error, the functions are 0
        let r = scan("import \"cuckoo\" rule a { condition: not cuckoo.network.host(/./) }", Some("{ not json"));
        assert!(r["errors"][0]["message"].as_str().unwrap().contains("Cuckoo report"), "{r}");
        assert_eq!(r["matches"][0]["rule"], json!("a"));
        let r = scan("import \"cuckoo\" rule a { condition: true }", Some("[1, 2]"));
        assert!(r["errors"][0]["message"].as_str().unwrap().contains("JSON object"), "{r}");
        // compile errors: no import, unknown member, wrong arguments
        for (rules, part) in [
            ("rule a { condition: cuckoo.network.host(/x/) }", "not imported"),
            ("import \"cuckoo\" rule a { condition: cuckoo.network.ftp(/x/) }", "no member"),
            ("import \"cuckoo\" rule a { condition: cuckoo.network.host(\"x\") }", "wrong arguments"),
            ("import \"cuckoo\" rule a { condition: cuckoo.network.tcp(/x/) }", "wrong arguments"),
            ("import \"cuckoo\" rule a { condition: cuckoo.sync.mutex }", "is a function"),
        ] {
            let c = super::super::check(&json!({ "rules": rules })).unwrap();
            assert!(c["errors"][0]["message"].as_str().unwrap().contains(part), "{rules}: {c}");
        }
    }
}
