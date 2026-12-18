//! The program in front of a self-extracting archive. It opens its own file as a ZIP and unpacks it.
//!
//! Usage: `setup.exe [destination] [-pPASSWORD] [-y] [-o+|-o-]`
//!
//! - `destination`: where to unpack. Without it, the archive's SFX settings decide, and failing
//!   those a folder named after the program, beside it.
//! - `-p`: the password. Without it, an encrypted archive asks for one, unless `-y` is given.
//! - `-y`: ask nothing. A missing password is then an error.
//! - `-o+` overwrites existing files, `-o-` skips them. Asked when neither is given and `-y` is
//!   not; with `-y`, files are overwritten.
//!
//! The archive comment may carry settings, one per line, after a line `;MyZipMaster SFX`:
//! `Title=`, `Path=` (`%TEMP%`, `%DESKTOP%` and `%HOME%` are expanded), `Run=` (a file to start
//! from the unpacked folder when done), `Silent=1` (as `-y`), `Overwrite=1|0`, `Text=` (shown
//! before unpacking; may repeat).

use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use zipmaster_core::ops::{self, ExtractOptions, ListOptions};
use zipmaster_core::{Ctx, Fs, NoProgress, OsFs};

#[derive(Default)]
struct Settings {
    title: Option<String>,
    path: Option<String>,
    run: Option<String>,
    silent: bool,
    overwrite: Option<bool>,
    text: Vec<String>,
}

fn settings_from(comment: Option<&str>) -> Settings {
    let mut s = Settings::default();
    let Some(comment) = comment else { return s };
    let mut on = false;
    for line in comment.lines() {
        let line = line.trim();
        if line.eq_ignore_ascii_case(";MyZipMaster SFX") {
            on = true;
            continue;
        }
        if !on || line.is_empty() || line.starts_with(';') {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else { continue };
        let value = value.trim().to_string();
        match key.trim().to_ascii_lowercase().as_str() {
            "title" => s.title = Some(value),
            "path" => s.path = Some(value),
            "run" | "setup" => s.run = Some(value),
            "silent" => s.silent = value == "1",
            "overwrite" => s.overwrite = Some(value == "1"),
            "text" => s.text.push(value),
            _ => {}
        }
    }
    s
}

fn expand(path: &str) -> String {
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_default();
    let temp = std::env::temp_dir().to_string_lossy().into_owned();
    let desktop = Path::new(&home).join("Desktop").to_string_lossy().into_owned();
    path.replace("%TEMP%", &temp).replace("%DESKTOP%", &desktop).replace("%HOME%", &home)
}

fn ask(question: &str) -> String {
    print!("{question}");
    let _ = io::stdout().flush();
    let mut line = String::new();
    let _ = io::stdin().lock().read_line(&mut line);
    line.trim().to_string()
}

fn main() {
    std::process::exit(match run() {
        Ok(()) => 0,
        Err(message) => {
            eprintln!("{message}");
            1
        }
    });
}

fn run() -> Result<(), String> {
    let me = std::env::current_exe().map_err(|e| format!("cannot find this program: {e}"))?;
    let me_text = me.to_string_lossy().into_owned();
    let mut dest: Option<String> = None;
    let mut password: Option<String> = None;
    let mut quiet = false;
    let mut overwrite: Option<bool> = None;
    for arg in std::env::args().skip(1) {
        if let Some(p) = arg.strip_prefix("-p") {
            password = Some(p.to_string());
        } else if arg == "-y" {
            quiet = true;
        } else if arg == "-o+" {
            overwrite = Some(true);
        } else if arg == "-o-" {
            overwrite = Some(false);
        } else if arg == "-h" || arg == "-?" || arg == "--help" {
            println!("{}", HELP);
            return Ok(());
        } else {
            dest = Some(arg);
        }
    }

    let fs: Fs = Arc::new(OsFs);
    let ctx = Ctx::new(fs, Arc::new(NoProgress));
    let info = ops::list(&ctx, &ListOptions { path: me_text.clone(), password: password.clone(), encoding: None }).map_err(|e| e.detail())?;
    let settings = settings_from(info.comment.as_deref());
    quiet |= settings.silent;
    if let Some(title) = &settings.title {
        println!("{title}");
    }
    if !quiet {
        for line in &settings.text {
            println!("{line}");
        }
    }

    let dest = dest.or_else(|| settings.path.as_deref().map(expand)).unwrap_or_else(|| {
        let stem = me.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "unpacked".into());
        me.parent().unwrap_or(Path::new(".")).join(stem).to_string_lossy().into_owned()
    });

    if info.encrypted && password.is_none() {
        if quiet {
            return Err("this archive needs a password: give it with -pPASSWORD".into());
        }
        password = Some(ask("Password: "));
    }

    let mode = match overwrite.or(settings.overwrite) {
        Some(true) => "overwrite",
        Some(false) => "skip",
        None if quiet => "overwrite",
        None => {
            let names = ops::conflicts(&ctx, &extract_options(&me_text, &dest, &password, "overwrite")).map_err(|e| e.detail())?;
            if names.is_empty() || ask(&format!("{} file(s) exist in {dest}. Overwrite them? [y/N] ", names.len())).eq_ignore_ascii_case("y") {
                "overwrite"
            } else {
                "skip"
            }
        }
    };

    let report = ops::extract(&ctx, &extract_options(&me_text, &dest, &password, mode)).map_err(|e| match e.code() {
        "wrong_password" => "wrong password".to_string(),
        _ => e.detail(),
    })?;
    if let Some(bad) = report.failed.first() {
        return Err(format!("{}: {}", bad.path, bad.detail));
    }
    println!("{} file(s) unpacked to {dest}", report.files);

    if let Some(run) = &settings.run {
        let target = PathBuf::from(&dest).join(run);
        std::process::Command::new(&target).current_dir(&dest).spawn().map_err(|e| format!("{}: {e}", target.display()))?;
    }
    Ok(())
}

fn extract_options(me: &str, dest: &str, password: &Option<String>, mode: &str) -> ExtractOptions {
    ExtractOptions {
        path: me.to_string(),
        dest: dest.to_string(),
        password: password.clone(),
        overwrite: Some(mode.to_string()),
        ..ExtractOptions::default()
    }
}

const HELP: &str = "Self-extracting archive made by MyZipMaster.

Usage: <program> [destination] [-pPASSWORD] [-y] [-o+|-o-]
  destination  folder to unpack into
  -pPASSWORD   password of an encrypted archive
  -y           ask nothing
  -o+ / -o-    overwrite / skip existing files";
