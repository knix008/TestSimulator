//! Developer tool: `cargo run --example anims -- <file>` — every slide's transition and animations
//! (effect, kind, start, delay, duration, direction, trigger, target name) after import.
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let data = std::fs::read(&a[1]).expect("read");
    let b = myspeech_core::open_document(&data, None).unwrap_or_else(|e| panic!("{e}"));
    let d: serde_json::Value = serde_json::from_str(&myspeech_core::bundle::decode(&b).unwrap().json).unwrap();
    for (i, s) in d["slides"].as_array().unwrap().iter().enumerate() {
        let names: std::collections::HashMap<String, String> = s["elements"].as_array().unwrap().iter().map(|e| (e["id"].as_str().unwrap_or("").to_string(), e["name"].as_str().unwrap_or("").to_string())).collect();
        let t = &s["transition"];
        println!("slide {} transition {} {} dur={} adv={}", i + 1, t["effect"], t["direction"], t["duration"], t["advance"]);
        for an in s["animations"].as_array().unwrap() {
            let nm = |k: &str| names.get(an[k].as_str().unwrap_or("")).cloned().unwrap_or_default();
            let trig = an["trigger"]["element"].as_str().map(|e| names.get(e).cloned().unwrap_or_default()).unwrap_or_default();
            println!("  {} {} {} start={} delay={} dur={} dir={} target={} trigger={}", an["kind"], an["effect"], an["amount"], an["start"], an["delay"], an["duration"], an["direction"], nm("target"), trig);
        }
    }
}
