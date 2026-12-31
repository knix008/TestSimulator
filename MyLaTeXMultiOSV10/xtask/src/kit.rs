//! What comes with the program: the typesetting engine (Tectonic, fetched once and checked) and the files it
//! needs for the samples and the menus, packed, so that a new installation typesets without a network.
//!   src-tauri/bin/tectonic-<system>[.exe]   src-tauri/bin/tex-cache.zip
use crate::util::{self, root};
use anyhow::{anyhow, bail, Context, Result};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};

const VERSION: &str = "0.17.0";
/// (system of ours, file of theirs, its SHA-256)
const FILES: [(&str, &str, &str); 5] = [
    ("x86_64-pc-windows-msvc", "x86_64-pc-windows-msvc.zip", "f61ce51f0b0ade1015b7de7ef368541c5424e9756ecbd0d7af97d6d48030845f"),
    ("x86_64-apple-darwin", "x86_64-apple-darwin.tar.gz", "7c90ef5b6ddb1eb1937e4337add5237b79338e4b9676459fa91187d24d6cdf80"),
    ("aarch64-apple-darwin", "aarch64-apple-darwin.tar.gz", "a3f1cac7c5678f01661a92212f58480ae3b0634115d880dbc59e2953ded45667"),
    ("x86_64-unknown-linux-gnu", "x86_64-unknown-linux-musl.tar.gz", "8533d07f9ccbd7a65824b9e0459041bca34af1eb33daba48f59215593753a3b7"),
    ("aarch64-unknown-linux-gnu", "aarch64-unknown-linux-musl.tar.gz", "b10954a95404f3ab2328d2fa59a5ebab8e657f893fab096f98be8db7c0c979b8"),
];

pub fn folder() -> PathBuf { root().join("src-tauri").join("bin") }
pub fn cache() -> PathBuf { folder().join("tex-cache.zip") }
/// Where the checks typeset: its cache is filled from the packed one.
pub fn home() -> PathBuf { util::target_dir().join("tex-home") }

fn system() -> Result<String> {
    let out = util::command("rustc").arg("-vV").output().context("rustc")?;
    String::from_utf8_lossy(&out.stdout).lines().find_map(|l| l.strip_prefix("host: ").map(String::from)).ok_or_else(|| anyhow!("rustc does not say which system this is"))
}

/// The engine for this system; fetched the first time.
pub fn tectonic() -> Result<PathBuf> {
    let system = system()?;
    let exe = folder().join(format!("tectonic-{system}{}", std::env::consts::EXE_SUFFIX));
    if exe.is_file() { return Ok(exe) }
    let (_, file, sum) = FILES.iter().find(|f| f.0 == system).ok_or_else(|| anyhow!("no engine is known for {system}"))?;
    let url = format!("https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40{VERSION}/tectonic-{VERSION}-{file}");
    println!("[kit] {url}");
    let d = util::temp_dir("mylatex-kit")?;
    let done = (|| {
        let packed = d.join(file);
        let curl = if cfg!(windows) { format!("{}\\System32\\curl.exe", std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into())) } else { "curl".into() };
        util::run(&curl, &["-fsSL", "--retry", "3", "-o", &packed.to_string_lossy(), &url], &d)?;
        let bytes = std::fs::read(&packed)?;
        let got: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
        if got != *sum { bail!("{file} is not the file it should be: SHA-256 {got}, not {sum}") }
        std::fs::create_dir_all(folder())?;
        if file.ends_with(".zip") {
            let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes))?; let mut b = vec![];
            z.by_name("tectonic.exe")?.read_to_end(&mut b)?; std::fs::write(&exe, b)?;
        } else {
            util::run("tar", &["-xzf", &packed.to_string_lossy(), "tectonic"], &d)?; std::fs::copy(d.join("tectonic"), &exe)?;
        }
        println!("[kit] {}", exe.display());
        Ok(exe.clone())
    })();
    let _ = std::fs::remove_dir_all(d);
    done
}

/// Typesets the samples (crates/texbuild/examples/samples.rs).
fn samples(args: &[&str], names: &[String]) -> Result<()> {
    let engine = tectonic()?;
    let status = util::command("cargo").args(["run", "--quiet", "-p", "texbuild", "--example", "samples", "--"]).args(args).args(names).env("MYLATEX_TECTONIC", engine).current_dir(root()).status()?;
    if !status.success() { bail!("something is wrong with a sample") }
    Ok(())
}
/// Both; the files of the engine are gathered by typesetting everything once with an empty store.
pub fn ready(anew: bool) -> Result<()> {
    tectonic()?;
    if cache().is_file() && !anew { return Ok(()) }
    println!("[kit] gathering the files the engine needs: every sample is typeset once, which fetches them (some minutes)");
    let home = util::target_dir().join("tex-seed");
    for d in [&home, &self::home()] { if d.exists() { std::fs::remove_dir_all(d)? } }
    samples(&["--home", &home.to_string_lossy(), "--cache", &cache().to_string_lossy()], &[])
}
/// The store of the checks, unpacked once.
pub fn unpacked() -> Result<PathBuf> {
    ready(false)?;
    let to = home().join("tex").join("cache");
    if to.join("bundles").is_dir() { return Ok(to) }
    std::fs::create_dir_all(&to)?;
    zip::ZipArchive::new(std::fs::File::open(cache())?)?.extract(&to)?;
    Ok(to)
}
/// The command that typesets the samples, for the checks.
pub fn checker(names: &[String]) -> Result<std::process::Command> {
    unpacked()?;
    let mut c = util::command("cargo");
    c.args(["run", "--quiet", "-p", "texbuild", "--example", "samples", "--", "--home"]).arg(home()).args(names).env("MYLATEX_TECTONIC", tectonic()?).current_dir(root());
    Ok(c)
}
/// `cargo xtask samples [names]` / `thumbs [names]`
pub fn check(names: &[String], thumbs: bool) -> Result<()> {
    unpacked()?;
    let (home, out) = (home(), root().join("assets").join("thumbs"));
    let (home, out) = (home.to_string_lossy(), out.to_string_lossy());
    let args = ["--home", &home, "--thumbs", &out];
    samples(&args[..if thumbs { 4 } else { 2 }], names)
}
/// `cargo xtask guides`: the guide and the tutorial with their pictures → doc/*.pdf (crates/texbuild/examples/guides.rs).
pub fn guides() -> Result<()> {
    unpacked()?;
    let status = util::command("cargo").args(["run", "--quiet", "-p", "texbuild", "--example", "guides", "--", "--home"]).arg(home()).env("MYLATEX_TECTONIC", tectonic()?).current_dir(root()).status()?;
    if !status.success() { bail!("something is wrong with a guide") }
    Ok(())
}
/// The engine and its files beside a program, under the names it looks for.
pub fn beside(dir: &Path) -> Result<()> {
    ready(false)?;
    std::fs::copy(tectonic()?, dir.join(format!("tectonic{}", std::env::consts::EXE_SUFFIX)))?;
    std::fs::copy(cache(), dir.join("tex-cache.zip"))?;
    Ok(())
}
