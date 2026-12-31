//! Installing a package so that it works: what it needs comes with it, and the built-in engine tries it once.
use crate::build::{build, Job};
use crate::store::{Installed, Store};
use crate::R;
use std::path::PathBuf;
use std::sync::{atomic::AtomicBool, Arc};

#[derive(Clone, Debug, Default, serde::Serialize)]
pub struct Outcome { pub package: Installed, /** Others that were installed for it. */ pub also: Vec<String> }
pub struct Ways { pub cache: Option<PathBuf>, pub temp: PathBuf }

/// `tell`: "download <name> <done> <all>", "try <name>", "needs <file>".
///
/// `newest`: the one of the network, though the engine's own collection has one that works.
pub fn install(store: &Store, name: &str, newest: bool, ways: &Ways, stop: &Arc<AtomicBool>, tell: &(dyn Fn(&str) + Sync)) -> R<Outcome> {
    let get = |n: &str| store.install(n, stop, &|d, a| tell(&format!("download {n} {d} {a}")));
    let known = store.catalogue().iter().find(|p| p.name == name).cloned().ok_or_else(|| format!("not in the catalogue: {name}"))?;
    if !newest && crate::engine::builtin().is_some() && known.files.iter().any(|f| f.ends_with(".sty") || f.ends_with(".cls")) {
        tell(&format!("try {name}"));
        let mut p = Installed { name: known.name.clone(), about: known.about.clone(), files: known.files.clone(), source: "collection".into(), tried: true, when: std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs()), ..Installed::default() };
        let (r, version) = attempt_with(store, &p, ways, stop, tell, &[name])?;
        if r.is_none() { p.files.clear(); p.version = version; store.note(&p)?; return Ok(Outcome { package: p, also: vec![] }) }
    }
    let mut out = Outcome { package: get(name)?, also: vec![] };
    let mut trouble = String::new();
    for _ in 0..12 {
        tell(&format!("try {name}"));
        let Some((t, missing)) = attempt(store, &out.package, ways, stop, tell)? else { trouble.clear(); break };
        trouble = t;
        // A file that is missing belongs to another package.
        let Some(p) = missing.and_then(|f| store.owner(&f)).filter(|p| p.name != name && !out.also.contains(&p.name)) else { break };
        get(&p.name)?;
        let _ = store.tried(&p.name, "");
        out.also.push(p.name);
    }
    store.tried(name, &trouble)?;
    out.package.tried = true; out.package.trouble = trouble;
    Ok(out)
}
/// Tries what is installed. → None: it works; else what the engine said and the file it missed.
pub fn attempt(store: &Store, p: &Installed, ways: &Ways, stop: &Arc<AtomicBool>, tell: &(dyn Fn(&str) + Sync)) -> R<Option<(String, Option<String>)>> { Ok(attempt_with(store, p, ways, stop, tell, &[])?.0) }
/// The second answer is the version the engine found.
fn attempt_with(store: &Store, p: &Installed, ways: &Ways, stop: &Arc<AtomicBool>, tell: &(dyn Fn(&str) + Sync), without: &[&str]) -> R<(Option<(String, Option<String>)>, String)> {
    let main = |e: &str| p.files.iter().find(|f| **f == format!("{}.{e}", p.name)).or_else(|| p.files.iter().filter(|f| f.ends_with(&format!(".{e}"))).min_by_key(|f| f.len())).map(|f| f.trim_end_matches(&format!(".{e}")).to_string());
    let text = match (main("sty"), main("cls")) {
        (Some(s), _) => format!("\\documentclass{{article}}\n\\usepackage{{{s}}}\n\\begin{{document}}\nx\n\\end{{document}}\n"),
        (None, Some(c)) => format!("\\documentclass{{{c}}}\n\\begin{{document}}\nx\n\\end{{document}}\n"),
        // Fonts and styles of sources cannot be tried by themselves.
        _ => return Ok((None, String::new())),
    };
    let dir = ways.temp.join(format!("try-{}-{}", std::process::id(), p.name));
    std::fs::create_dir_all(dir.join("in")).map_err(crate::say)?;
    std::fs::write(dir.join("in/try.tex"), text).map_err(crate::say)?;
    let job = Job { root: dir.join("in"), main: "try.tex".into(), out: dir.join("out"), search: store.installed().iter().filter(|i| !i.files.is_empty() && !without.contains(&i.name.as_str()) && (i.trouble.is_empty() || i.name == p.name)).map(|i| store.home().join(&i.name)).collect(), cache: ways.cache.clone(), seconds: 900, halt: true, ..Job::default() };
    let r = build(&job, stop, &|t| if let Some(f) = t.strip_prefix("download ") { tell(&format!("needs {f}")) });
    let _ = std::fs::remove_dir_all(&dir);
    let r = r?;
    if r.cancelled { return Err("stopped".into()) }
    let Some(e) = r.notes.iter().find(|n| n.level == "error") else { return Ok((None, version(&r.log, &p.files))) };
    let missing = r.notes.iter().find_map(|n| missing_file(&n.text));
    Ok((Some((e.text.clone(), missing)), String::new()))
}
/// "Package: tcolorbox 2021/11/28 version 4.52 text color boxes" → "4.52", or the date.
fn version(log: &str, files: &[String]) -> String {
    let own = |n: &str| files.iter().any(|f| f.rsplit_once('.').is_some_and(|f| f.0 == n));
    let Some(l) = log.lines().find_map(|l| { let r = l.strip_prefix("Package: ").or_else(|| l.strip_prefix("Document Class: "))?; let (n, r) = r.split_once(' ')?; own(n).then_some(r) }) else { return String::new() };
    let is = |w: &str| w.trim_start_matches(['v', 'V']).starts_with(|c: char| c.is_ascii_digit()) && !w.contains('/') && w.len() < 12;
    let mut w = l.split_whitespace();
    let date = w.next().unwrap_or("").to_string();
    w.take(2).find(|w| is(w) && !(w.len() == 10 && w.matches('-').count() == 2)).map(|v| v.trim_start_matches(['v', 'V']).trim_end_matches(',').to_string()).unwrap_or(date)
}
/// "File `foo.sty' not found" → foo.sty
pub fn missing_file(t: &str) -> Option<String> {
    let (_, r) = t.split_once("File `")?; let (f, r) = r.split_once('\'')?;
    (r.trim_start().starts_with("not found") && f.contains('.')).then(|| f.to_string())
}
