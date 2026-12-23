//! The CVSS base score of a vector. Version 3 exactly by its formula; a version 4 vector is read as the
//! version 3 metrics it corresponds to, which is close but not the official number.
use std::collections::HashMap;

pub fn score(vector: &str) -> Option<f64> {
    let m: HashMap<&str, &str> = vector.split('/').filter_map(|p| p.split_once(':')).collect();
    let version = *m.get("CVSS")?;
    let get = |k: &str| m.get(k).copied();
    let (changed, c, i, a, ui) = if version.starts_with("3") {
        (get("S")? == "C", get("C")?, get("I")?, get("A")?, get("UI")? == "R")
    } else if version.starts_with('4') {
        let beyond = ["SC", "SI", "SA"].iter().any(|k| get(k).is_some_and(|v| v != "N"));
        (beyond, get("VC")?, get("VI")?, get("VA")?, get("UI")? != "N")
    } else {
        return None;
    };
    let impact = |v: &str| Some(match v { "H" => 0.56, "L" => 0.22, "N" => 0.0, _ => return None });
    let av = match get("AV")? { "N" => 0.85, "A" => 0.62, "L" => 0.55, "P" => 0.2, _ => return None };
    let hard = get("AC")? == "H" || get("AT").is_some_and(|v| v == "P");
    let ac = if hard { 0.44 } else { 0.77 };
    let pr = match (get("PR")?, changed) { ("N", _) => 0.85, ("L", false) => 0.62, ("L", true) => 0.68, ("H", false) => 0.27, ("H", true) => 0.5, _ => return None };
    let ui = if ui { 0.62 } else { 0.85 };
    let iss: f64 = 1.0 - (1.0 - impact(c)?) * (1.0 - impact(i)?) * (1.0 - impact(a)?);
    let hit = if changed { 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02).powi(15) } else { 6.42 * iss };
    if hit <= 0.0 {
        return Some(0.0);
    }
    let ease = 8.22 * av * ac * pr * ui;
    let raw = if changed { 1.08 * (hit + ease) } else { hit + ease };
    // Rounded up to one decimal, as the standard defines it.
    let n = (raw.min(10.0) * 100_000.0).round() as i64;
    Some(if n % 10_000 == 0 { n as f64 / 100_000.0 } else { ((n / 10_000) + 1) as f64 / 10.0 })
}

#[cfg(test)]
mod tests {
    use super::score;

    #[test]
    fn known_scores() {
        for (v, want) in [("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H", 10.0), ("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H", 9.8), ("CVSS:3.0/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N", 6.1), ("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N", 7.5), ("CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H", 7.8), ("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N", 0.0)] {
            assert_eq!(score(v), Some(want), "{v}");
        }
        assert!(score("CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N").unwrap() >= 9.0);
        assert_eq!(score("AV:N/AC:L/Au:N/C:P/I:P/A:P"), None);
        assert_eq!(score("garbage"), None);
    }
}
