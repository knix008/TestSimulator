//! The engines of this computer: the one that comes with the program and those of an installed TeX system.
use crate::quiet;
use serde::Serialize;
use std::path::{Path, PathBuf};

pub const BUILTIN: &str = "tectonic";
/// Engines of an installed TeX system.
pub const INSTALLED: [&str; 3] = ["pdflatex", "xelatex", "lualatex"];

#[derive(Clone, Debug, Serialize)]
pub struct Engine { pub id: String, pub path: PathBuf, pub version: String, pub system: String }

const EXE: &str = std::env::consts::EXE_SUFFIX;

/// The engine that comes with the program: beside it, or where `MYOMNIDOCS_TECTONIC` says, or on the path.
pub fn builtin() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("MYOMNIDOCS_TECTONIC").map(PathBuf::from).filter(|p| p.is_file()) { return Some(p) }
    let beside = std::env::current_exe().ok()?.parent()?.join(format!("tectonic{EXE}"));
    if beside.is_file() { return Some(beside) }
    on_path("tectonic", &[])
}
fn on_path(name: &str, more: &[PathBuf]) -> Option<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path).chain(more.iter().cloned()).map(|d| d.join(format!("{name}{EXE}"))).find(|p| p.is_file())
}
/// Usual places of TeX systems: a program started from the desktop often does not have them on its path.
fn places() -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = vec![];
    let years = |root: &str, sub: &[&str], v: &mut Vec<PathBuf>| { let mut y: Vec<_> = std::fs::read_dir(root).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("20"))).collect(); y.sort(); for y in y.into_iter().rev() { for s in sub { v.push(y.join(s)) } } };
    if cfg!(windows) {
        for d in ["C:/texlive", "D:/texlive"] { years(d, &["bin/windows", "bin/win32"], &mut v) }
        for k in ["ProgramFiles", "LOCALAPPDATA"] { if let Some(b) = std::env::var_os(k).map(PathBuf::from) { v.push(b.join("MiKTeX/miktex/bin/x64")); v.push(b.join("Programs/MiKTeX/miktex/bin/x64")) } }
    } else {
        years("/usr/local/texlive", &["bin/x86_64-linux", "bin/aarch64-linux", "bin/universal-darwin"], &mut v);
        for d in ["/Library/TeX/texbin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] { v.push(d.into()) }
    }
    v
}
fn version(p: &Path) -> Option<String> {
    let mut c = quiet(p); c.arg("--version").stdin(std::process::Stdio::null());
    let out = c.output().ok()?;
    let t = String::from_utf8_lossy(&out.stdout).into_owned();
    t.lines().map(str::trim).find(|l| !l.is_empty()).map(String::from)
}
/// A tool beside an engine: bibtex, biber.
pub fn tool(name: &str, engine: &Path) -> Option<PathBuf> { let p = engine.with_file_name(format!("{name}{EXE}")); if p.is_file() { Some(p) } else { on_path(name, &places()) } }

/// `own`: folders the user named in the settings, looked into first.
pub fn find(id: &str, own: &[PathBuf]) -> Option<PathBuf> {
    if id == BUILTIN { return builtin() }
    if !INSTALLED.contains(&id) { return None }
    own.iter().map(|d| d.join(format!("{id}{EXE}"))).find(|p| p.is_file()).or_else(|| on_path(id, &places()))
}
pub fn all(own: &[PathBuf]) -> Vec<Engine> {
    let ids: Vec<&str> = std::iter::once(BUILTIN).chain(INSTALLED).collect();
    let work: Vec<_> = ids.into_iter().filter_map(|id| Some((id, find(id, own)?))).map(|(id, path)| std::thread::spawn(move || { let version = version(&path)?; let system = if id == BUILTIN { "".into() } else if version.contains("MiKTeX") { "MiKTeX".into() } else if version.contains("TeX Live") { "TeX Live".into() } else { String::new() }; Some(Engine { id: id.into(), path, version, system }) })).collect();
    work.into_iter().filter_map(|w| w.join().ok().flatten()).collect()
}
