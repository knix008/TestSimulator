//! The examples of the start page: small weak things to try the checks on. Each opens as a project
//! of its own; its files are written into the program's data folder, never into the user's.
use crate::engine::Engine;
use crate::error::{Error, Result};
use crate::model::Target;
use crate::{practice, project};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

#[derive(Deserialize)]
pub struct Sample {
    pub id: String,
    pub kind: String,
    icon: String,
    ko: String,
    en: String,
    dko: String,
    den: String,
    #[serde(default)]
    pub options: Value,
    /// Rules that must find something (a name may end in *), and rules that must not.
    pub expect: Vec<String>,
    #[serde(default)]
    pub absent: Vec<String>,
}
#[derive(Deserialize)]
struct Index { sample: Vec<Sample> }

fn files() -> &'static [(String, Vec<u8>)] {
    static F: OnceLock<Vec<(String, Vec<u8>)>> = OnceLock::new();
    F.get_or_init(|| {
        let mut all = vec![];
        flate2::read::ZlibDecoder::new(&include_bytes!(concat!(env!("OUT_DIR"), "/samples.bin"))[..]).read_to_end(&mut all).expect("part of the program");
        let (mut rest, mut parts) = (&all[..], vec![]);
        while let Some((n, r)) = rest.split_first_chunk::<4>() {
            let (part, r) = r.split_at(u32::from_le_bytes(*n) as usize);
            parts.push(part.to_vec());
            rest = r;
        }
        parts.chunks(2).map(|p| (String::from_utf8_lossy(&p[0]).into_owned(), p[1].clone())).collect()
    })
}
pub fn all() -> &'static [Sample] {
    static S: OnceLock<Vec<Sample>> = OnceLock::new();
    S.get_or_init(|| {
        let text = &files().iter().find(|f| f.0 == "samples.toml").expect("part of the program").1;
        toml::from_str::<Index>(&String::from_utf8_lossy(text)).expect("part of the program").sample
    })
}
pub fn find(id: &str) -> Result<&'static Sample> {
    all().iter().find(|s| s.id == id).ok_or_else(|| Error::new("not-found", id))
}
impl Sample {
    pub fn name(&self, english: bool) -> &str {
        if english { &self.en } else { &self.ko }
    }
    /// Its files as they were made, below `dir`; what else lies there stays.
    fn write(&self, dir: &Path) -> Result<PathBuf> {
        let head = format!("{}/", self.id);
        for (name, bytes) in files().iter().filter(|f| f.0.starts_with(&head)) {
            let at = dir.join(name);
            if std::fs::read(&at).is_ok_and(|b| b == *bytes) { continue }
            std::fs::create_dir_all(at.parent().unwrap_or(dir))?;
            std::fs::write(at, bytes)?;
        }
        Ok(dir.join(&self.id))
    }
    /// What is to be checked, with its files in place.
    pub fn target(&self, dir: &Path, english: bool) -> Result<Target> {
        let mut options = if self.options.is_object() { self.options.clone() } else { json!({}) };
        let address = if self.kind == "web" {
            let a = practice::start(self.options["practiceFixed"] == true, !english)?;
            options["practice"] = json!(a);
            a
        } else {
            // There is no history of versions to read, and the folder may lie inside somebody's repository.
            options["history"] = json!(false);
            options["ignored"] = json!(true);
            self.write(dir)?.to_string_lossy().into_owned()
        };
        Ok(Target { name: self.name(english).into(), kind: self.kind.clone(), address, authorized: true, options, ..Default::default() })
    }
}
/// For the start page, in both languages.
pub fn list() -> Value {
    json!(all().iter().map(|s| json!({ "id": s.id, "kind": s.kind, "icon": s.icon, "name": [&s.ko, &s.en], "about": [&s.dko, &s.den] })).collect::<Vec<_>>())
}
/// A new project with this example in it; the target to check.
pub fn open(e: &Engine, id: &str, english: bool, discard: bool) -> Result<Value> {
    let s = find(id)?;
    let t = s.target(&e.dir.join("samples"), english)?;
    project::create(e, &json!({ "name": s.name(english), "description": if english { &s.den } else { &s.dko }, "rulesOff": [], "discard": discard }))?;
    let store = e.store();
    let id = store.save_target(&t)?;
    store.set_meta("sample", &s.id)?;
    Ok(json!(store.target(id)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn twenty_examples_in_both_languages() {
        assert_eq!(all().len(), 20);
        for s in all() {
            assert!(s.en.is_ascii() && s.den.is_ascii() && !s.ko.is_empty() && !s.dko.is_empty(), "{}", s.id);
            assert!(s.kind == "web" || files().iter().any(|f| f.0.starts_with(&format!("{}/", s.id))), "{} has no files", s.id);
            for r in s.expect.iter().chain(&s.absent) { assert!(crate::catalog::all().rules.keys().any(|k| k == r || r.strip_suffix('*').is_some_and(|p| k.starts_with(p))), "{}: no such rule: {r}", s.id) }
        }
        for (name, _) in files() { assert!(!name.contains('/') || all().iter().any(|s| name.starts_with(&format!("{}/", s.id))), "{name} belongs to no example") }
    }
}
