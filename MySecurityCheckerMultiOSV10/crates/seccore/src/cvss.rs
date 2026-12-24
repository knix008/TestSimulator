//! The CVSS score of a vector, exactly as the standards define it: version 3 by its formula, version 4
//! by the table of MacroVectors and the distance within one (FIRST, CVSS v4.0 specification, section 8).
use std::collections::HashMap;
use std::sync::OnceLock;

type Metrics<'a> = HashMap<&'a str, &'a str>;

pub fn score(vector: &str) -> Option<f64> {
    let m: Metrics = vector.trim().split('/').filter_map(|p| p.split_once(':')).collect();
    match m.get("CVSS")?.chars().next()? { '3' => third(&m), '4' => fourth(&m), _ => None }
}

fn third(m: &Metrics) -> Option<f64> {
    let get = |k: &str| m.get(k).copied();
    let changed = get("S")? == "C";
    let impact = |v: &str| Some(match v { "H" => 0.56, "L" => 0.22, "N" => 0.0, _ => return None });
    let av = match get("AV")? { "N" => 0.85, "A" => 0.62, "L" => 0.55, "P" => 0.2, _ => return None };
    let ac = if get("AC")? == "H" { 0.44 } else { 0.77 };
    let pr = match (get("PR")?, changed) { ("N", _) => 0.85, ("L", false) => 0.62, ("L", true) => 0.68, ("H", false) => 0.27, ("H", true) => 0.5, _ => return None };
    let ui = if get("UI")? == "R" { 0.62 } else { 0.85 };
    let iss: f64 = 1.0 - (1.0 - impact(get("C")?)?) * (1.0 - impact(get("I")?)?) * (1.0 - impact(get("A")?)?);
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

/// The score of a MacroVector; there are none for combinations that cannot be.
fn table(eq: [usize; 6]) -> Option<f64> {
    static T: OnceLock<HashMap<usize, f64>> = OnceLock::new();
    let key = |eq: [usize; 6]| eq.iter().fold(0, |a, d| a * 10 + d);
    T.get_or_init(|| {
        let words: Vec<&str> = include_str!("../rules/cvss4.txt").lines().filter(|l| !l.starts_with('#')).flat_map(str::split_whitespace).collect();
        words.chunks_exact(2).map(|p| (p[0].parse().expect("a fixed table"), p[1].parse().expect("a fixed table"))).collect()
    }).get(&key(eq)).copied()
}

/// How far a value is from the worst one, in steps.
fn level(metric: &str, value: &str) -> Option<i32> {
    let order = match metric { "AV" => "NALP", "PR" => "NLH", "UI" => "NPA", "AC" => "LH", "AT" => "NP", "VC" | "VI" | "VA" => "HLN", "SC" | "SI" | "SA" => "SHLN", _ => "HML" };
    order.find(value).filter(|_| value.len() == 1).map(|i| i as i32)
}

fn fourth(m: &Metrics) -> Option<f64> {
    // A changed value for this place counts before the base; what is not defined counts as the worst.
    let get = |k: &str| -> Option<&str> {
        if let Some(v) = m.get(format!("M{k}").as_str()).filter(|v| **v != "X") { return Some(v) }
        match m.get(k).copied() { None | Some("X") => match k { "E" => Some("A"), "CR" | "IR" | "AR" => Some("H"), _ => None }, v => v }
    };
    let is = |k: &str, v: &str| get(k) == Some(v);
    for k in ["AV", "AC", "AT", "PR", "UI", "VC", "VI", "VA", "SC", "SI", "SA"] { level(k, get(k)?)?; }
    if ["VC", "VI", "VA", "SC", "SI", "SA"].iter().all(|k| is(k, "N")) { return Some(0.0) }
    let easy = [is("AV", "N"), is("PR", "N"), is("UI", "N")];
    let eq = [
        if easy.iter().all(|e| *e) { 0 } else if easy.iter().any(|e| *e) && !is("AV", "P") { 1 } else { 2 },
        usize::from(!(is("AC", "L") && is("AT", "N"))),
        if is("VC", "H") && is("VI", "H") { 0 } else if ["VC", "VI", "VA"].iter().any(|k| is(k, "H")) { 1 } else { 2 },
        if is("SI", "S") || is("SA", "S") { 0 } else if ["SC", "SI", "SA"].iter().any(|k| is(k, "H")) { 1 } else { 2 },
        match get("E")? { "A" => 0, "P" => 1, "U" => 2, _ => return None },
        usize::from(![("CR", "VC"), ("IR", "VI"), ("AR", "VA")].iter().any(|(r, v)| is(r, "H") && is(v, "H"))),
    ];
    let value = table(eq)?;
    let down = |i: &[usize]| { let mut e = eq; for n in i { e[*n] += 1 } table(e) };
    // The worst vectors of this MacroVector: the distance to the first one that is worse in everything.
    let one: &[&str] = [&["NNN"][..], &["ANN", "NLN", "NNP"], &["PNN", "ALP"]][eq[0]];
    let two: &[&str] = [&["LN"][..], &["HN", "LP"]][eq[1]];
    let three: &[&str] = match (eq[2], eq[5]) { (0, 0) => &["HHHHHH"], (0, 1) => &["HHLMMH", "HHHMMM"], (1, 0) => &["LHHHHH", "HLHHHH"], (1, _) => &["LHLHMH", "LHHHMM", "HLHMHM", "HLLMHH", "LLHHHM"], _ => &["LLLHHH"] };
    let four = ["HSS", "HHH", "LLL"][eq[3]];
    let distance = |names: [&str; 6], worst: &str| -> Option<i32> {
        let mut sum = 0;
        for (k, w) in names.iter().zip(worst.split("").filter(|c| !c.is_empty())) {
            let d = level(k, get(k)?)? - level(k, w)?;
            if d < 0 { return None }
            sum += d;
        }
        Some(sum)
    };
    let nearest = |names: [&str; 6], all: &[&str]| all.iter().find_map(|w| distance(names, w)).unwrap_or(0);
    let parts = [
        (down(&[0]), nearest(["AV", "PR", "UI", "", "", ""], one), [1, 4, 5][eq[0]]),
        (down(&[1]), nearest(["AC", "AT", "", "", "", ""], two), [1, 2][eq[1]]),
        (match (eq[2], eq[5]) { (1, 1) | (0, 1) => down(&[2]), (1, 0) => down(&[5]), (0, 0) => [down(&[5]), down(&[2])].into_iter().flatten().reduce(f64::max), _ => down(&[2, 5]) }, nearest(["VC", "VI", "VA", "CR", "IR", "AR"], three), match (eq[2], eq[5]) { (0, 0) => 7, (0, _) => 6, (1, _) => 8, _ => 10 }),
        (down(&[3]), nearest(["SC", "SI", "SA", "", "", ""], &[four]), [6, 5, 4][eq[3]]),
        (down(&[4]), 0, 1),
    ];
    let known: Vec<f64> = parts.iter().filter_map(|(lower, far, depth)| Some((value - (*lower)?) * f64::from(*far) / f64::from(*depth))).collect();
    let mean = if known.is_empty() { 0.0 } else { known.iter().sum::<f64>() / known.len() as f64 };
    Some(((value - mean).clamp(0.0, 10.0) * 10.0).round() / 10.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_scores() {
        for (v, want) in [("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H", 10.0), ("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H", 9.8), ("CVSS:3.0/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N", 6.1), ("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N", 7.5), ("CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H", 7.8), ("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N", 0.0)] {
            assert_eq!(score(v), Some(want), "{v}");
        }
        assert_eq!(score("AV:N/AC:L/Au:N/C:P/I:P/A:P"), None);
        assert_eq!(score("garbage"), None);
        assert_eq!(score("CVSS:4.0/AV:N"), None);
    }
    /// Worked out with FIRST's own calculator.
    #[test]
    fn version_four_agrees_with_the_calculator_of_the_standard() {
        let mut n = 0;
        for l in include_str!("../tests/cvss4-known.txt").lines().filter(|l| !l.starts_with('#')) {
            let (v, want) = l.split_once(' ').unwrap();
            assert_eq!(score(v), want.parse().ok(), "{v}");
            n += 1;
        }
        assert!(n >= 300);
    }
}
