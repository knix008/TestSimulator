//! Where maps and heights come from: the built-in list, and how an address is made for a tile.
use crate::R;
use serde_json::Value;
use std::f64::consts::PI;

pub fn catalog() -> Value {
    serde_json::from_str(include_str!("../data/sources.json")).expect("the list of sources is checked by a test")
}

/// Puts a tile into an address. Known words: {z} {x} {y} {-y} (rows from the south) {q} (quadkey)
/// {s} (a, b, c) {key} {bbox} (for WMS in EPSG:3857).
pub fn url(pattern: &str, z: u32, x: i64, y: i64, key: &str) -> R<String> {
    if !(pattern.starts_with("https://") || pattern.starts_with("http://")) {
        return Err("the address starts with http:// or https://".into());
    }
    let n = 1i64 << z;
    let x = x.rem_euclid(n);
    let mut out = pattern.replace("{z}", &z.to_string()).replace("{x}", &x.to_string()).replace("{y}", &y.to_string()).replace("{-y}", &(n - 1 - y).to_string());
    out = out.replace("{s}", ["a", "b", "c"][((x + y).rem_euclid(3)) as usize]).replace("{key}", key);
    if out.contains("{q}") {
        let q: String = (0..z).rev().map(|i| char::from(b'0' + ((x >> i & 1) + 2 * (y >> i & 1)) as u8)).collect();
        out = out.replace("{q}", &q);
    }
    for word in ["{bbox}", "{bbox-epsg-3857}"] {
        if out.contains(word) {
            let (r, s) = (PI * crate::geo::A, 2.0 * PI * crate::geo::A / n as f64);
            out = out.replace(word, &format!("{:.4},{:.4},{:.4},{:.4}", x as f64 * s - r, r - (y + 1) as f64 * s, (x + 1) as f64 * s - r, r - y as f64 * s));
        }
    }
    Ok(out)
}

/// Is this a usable pattern? It must say which tile it wants.
pub fn check(pattern: &str) -> R<()> {
    url(pattern, 3, 1, 2, "k")?;
    let has = |w: &str| pattern.contains(w);
    if has("{q}") || has("{bbox}") || has("{bbox-epsg-3857}") || has("{z}") && has("{x}") && (has("{y}") || has("{-y}")) { Ok(()) } else { Err("the address needs {z}, {x} and {y}".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_is_complete() {
        let all = catalog();
        let all = all.as_array().unwrap();
        let mut ids = std::collections::HashSet::new();
        for s in all {
            let t = |k: &str| s[k].as_str().unwrap_or("");
            assert!(ids.insert(t("id")), "{} twice", t("id"));
            for k in ["kind", "icon", "ko", "en", "url", "by", "link"] {
                assert!(!t(k).is_empty(), "{}: no {k}", t("id"));
            }
            assert!(s["max"].as_u64().is_some());
            if !t("atlas").is_empty() {
                // Painted by the engine itself.
                assert!(t("url").starts_with("atlas:") && crate::atlas::tile(t("atlas"), 1, 0, 0, 64).is_ok());
                continue;
            }
            assert!(t("url").starts_with("https://"));
            if !["vector", "buildings", "things"].contains(&t("kind")) {
                check(t("url")).unwrap();
            }
            assert_eq!(t("url").contains("{key}"), !t("key").is_empty(), "{}", t("id"));
            assert_eq!(t("kind") == "height", crate::dem::Code::named(t("code")).is_ok(), "{}", t("id"));
        }
        let many = |k: &str| all.iter().filter(|s| s["kind"] == k).count();
        assert!(many("map") >= 20 && many("height") >= 5 && many("overlay") >= 5 && many("vector") == 1 && many("buildings") == 1 && many("things") == 1);
    }
    #[test]
    fn addresses() {
        assert_eq!(url("https://a/{z}/{x}/{y}.png?k={key}", 3, 9, 2, "K").unwrap(), "https://a/3/1/2.png?k=K");
        assert_eq!(url("https://a/{z}/{x}/{-y}", 3, 1, 2, "").unwrap(), "https://a/3/1/5");
        assert_eq!(url("https://a/{q}", 3, 3, 5, "").unwrap(), "https://a/213");
        assert_eq!(url("https://a?b={bbox}", 0, 0, 0, "").unwrap(), "https://a?b=-20037508.3428,-20037508.3428,20037508.3428,20037508.3428");
        assert!(url("ftp://a/{z}/{x}/{y}", 1, 0, 0, "").is_err());
        assert!(check("https://a/{z}/{x}").is_err() && check("https://a/wms?bbox={bbox-epsg-3857}").is_ok());
    }
}
