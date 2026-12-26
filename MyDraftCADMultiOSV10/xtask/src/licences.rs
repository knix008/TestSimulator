//! The notices of everything the program is built from → public/licences.txt, which the About window shows.
use crate::util;
use anyhow::{bail, Context, Result};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::Path;

pub fn run() -> Result<()> {
    let root = util::root();
    // The 3D engine is a workspace of its own, with the newer Rust that its folder names.
    let mut packages: Vec<Value> = vec![];
    for (dir, more) in [(root.clone(), &[][..]), (root.join("solid"), &["--filter-platform", "wasm32-unknown-unknown"][..])] {
        let out = util::command("cargo").env_remove("RUSTUP_TOOLCHAIN").env_remove("CARGO").args(["metadata", "--format-version", "1", "--offline"]).args(more).current_dir(&dir).output()?;
        if !out.status.success() {
            bail!("cargo metadata in {}: {}", dir.display(), String::from_utf8_lossy(&out.stderr));
        }
        let mut all: Value = serde_json::from_slice(&out.stdout)?;
        packages.extend(all["packages"].as_array_mut().context("no packages")?.drain(..));
    }
    packages.sort_by_key(|p| p["id"].to_string());
    packages.dedup_by_key(|p| p["id"].to_string());
    let mut list = vec![];
    // Many carry the same words: each text stands once, with the names it belongs to.
    let mut texts: BTreeMap<String, (String, Vec<String>)> = BTreeMap::new();
    for p in &packages {
        // Those without a source are ours.
        if p["source"].is_null() {
            continue;
        }
        let word = |k: &str| p[k].as_str().unwrap_or("");
        let name = format!("{} {}", word("name"), word("version"));
        list.push(format!("{name}\n    {}\n    {}", if word("license").is_empty() { "see its licence file" } else { word("license") }, if word("repository").is_empty() { "https://crates.io/" } else { word("repository") }));
        let dir = Path::new(word("manifest_path")).parent().context("no folder")?;
        // In a repository of many crates the licence stands at its top.
        let holds = |d: &Path| std::fs::read_dir(d).is_ok_and(|l| l.flatten().any(|f| f.file_name().to_string_lossy().to_uppercase().starts_with("LICEN")));
        let git = word("source").starts_with("git");
        let dir = if git { dir.ancestors().take(5).find(|d| holds(d)).unwrap_or(dir) } else { dir };
        for f in std::fs::read_dir(dir)?.flatten() {
            let file = f.file_name().to_string_lossy().to_uppercase();
            if !f.path().is_file() || !["LICENSE", "LICENCE", "COPYING", "NOTICE", "COPYRIGHT", "UNLICENSE", "THIRD"].iter().any(|w| file.starts_with(w)) {
                continue;
            }
            let Ok(text) = std::fs::read_to_string(f.path()) else { continue };
            let key: String = text.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
            let names = &mut texts.entry(key).or_insert_with(|| (text.replace("\r\n", "\n").trim().to_string(), vec![])).1;
            if !names.contains(&name) {
                names.push(name.clone());
            }
        }
    }
    list.sort();
    // Where the kernel comes from stands in one place only.
    let manifest = std::fs::read_to_string(root.join("solid/Cargo.toml"))?;
    let kernel = manifest.split("git = \"").nth(1).and_then(|s| s.split('"').next()).context("no kernel in solid/Cargo.toml")?;
    let mut o = format!(
        "MyDraftCAD is built with the work of others. Their notices follow.\n\nParts under the Mozilla Public License 2.0 are used unchanged; their source code is at the addresses given in the list.\n\nThe names and explanations of the 3D commands (src/solid/words.json, src/solid/rare.js) are based on the locale files of {kernel}, used and changed under the MIT licence.\n\n{} parts\n\n{}\n",
        list.len(),
        list.join("\n")
    );
    let mut texts: Vec<_> = texts.into_values().collect();
    texts.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then(a.1.cmp(&b.1)));
    for (text, mut names) in texts {
        names.sort();
        o += &format!("\n{}\n{}\n\n{text}\n", "=".repeat(78), names.join(", "));
    }
    let path = root.join("public/licences.txt");
    std::fs::write(&path, &o)?;
    println!("{}: {} parts, {} KB", path.display(), list.len(), o.len() / 1024);
    Ok(())
}
