//! The installer category (opt-in, Windows): `cargo xtask build win`, then the NSIS installer and the
//! script Tauri generated are checked, the script is compiled again to see makensis warnings about
//! hooks.nsh, and the hook logic runs against a fake installation (test/installer/hooks-cases.mjs, in
//! a headless browser page — the real installer never runs).
use super::{run_job, Options, Report};
use crate::report::TestResult;
use crate::runner::Limits;
use crate::spinner::spin;
use crate::util::{self, root, NAME};
use anyhow::{bail, Result};
use std::collections::HashMap;
use std::time::{Duration, Instant};

fn check(report: Report, group: &str, name: &str, test: impl FnOnce() -> Result<()>) {
    let start = Instant::now();
    let outcome = test();
    let ms = start.elapsed().as_secs_f64() * 1000.0;
    report(match outcome {
        Ok(()) => TestResult::pass(group, name, ms),
        Err(e) => TestResult::fail(group, name, ms, &format!("{e:#}")),
    });
}

fn makensis() -> Option<std::path::PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA").map(std::path::PathBuf::from);
    [local.map(|l| l.join("tauri").join("NSIS").join("makensis.exe")), Some("C:\\Program Files (x86)\\NSIS\\makensis.exe".into())].into_iter().flatten().find(|p| p.is_file())
}

pub fn run(report: Report, options: &Options) -> Result<()> {
    if !cfg!(windows) {
        report(TestResult { skipped: Some("Windows only".into()), ..TestResult::pass("installer", "the Windows installer is built on Windows", 0.0) });
        return Ok(());
    }
    let version = util::version()?;
    spin("building the installer (cargo xtask build win, a few minutes)…");
    let start = Instant::now();
    let me = std::env::current_exe()?;
    let built = util::command(&me.to_string_lossy()).args(["build", "win"]).current_dir(root()).output()?;
    let exe = root().join("release").join(format!("{NAME}-Setup-{version}.exe"));
    let ok = built.status.success() && exe.is_file();
    let text = format!("{}{}", String::from_utf8_lossy(&built.stdout), String::from_utf8_lossy(&built.stderr));
    report(if ok { TestResult::pass("build", "cargo xtask build win → NSIS installer", start.elapsed().as_secs_f64() * 1000.0) } else { TestResult::fail("build", "cargo xtask build win → NSIS installer", start.elapsed().as_secs_f64() * 1000.0, &util::tail(&text, 15)) });
    if !exe.is_file() {
        return Ok(());
    }
    let nsis_dir = root().join("src-tauri").join("target").join("release").join("nsis").join("x64");
    let nsi = std::fs::read_to_string(nsis_dir.join("installer.nsi")).unwrap_or_default();
    let g = "installer";
    check(report, g, "installer size and header (MZ)", || {
        let bytes = std::fs::read(&exe)?;
        if &bytes[..2] != b"MZ" || bytes.len() < 1_000_000 {
            bail!("size {}", bytes.len());
        }
        Ok(())
    });
    check(report, g, "installer languages: Korean and English to choose from", || {
        for part in ["Korean.nsh", "English.nsh", "MUI_LANGDLL_DISPLAY"] {
            if !nsi.contains(part) && !nsis_dir.join(part).exists() {
                bail!("{part}");
            }
        }
        Ok(())
    });
    check(report, g, "installer icon = program icon", || {
        let defined = nsi.lines().any(|l| l.starts_with("!define INSTALLERICON \"") && (l.ends_with("\\icons\\icon.ico\"") || l.ends_with("/icons/icon.ico\"")));
        if !defined || !nsi.contains("!define MUI_ICON \"${INSTALLERICON}\"") {
            bail!("INSTALLERICON");
        }
        Ok(())
    });
    check(report, g, "file types registered: .myuml / .mumlt", || {
        for part in ["APP_ASSOCIATE \"myuml\" \"MyUMLMaker.Project\"", "APP_ASSOCIATE \"mumlt\" \"MyUMLMaker.Template\""] {
            if !nsi.contains(part) {
                bail!("{part}");
            }
        }
        Ok(())
    });
    check(report, g, "document icon files installed (project.ico, template.ico)", || {
        for part in ["\"/oname=project.ico\"", "\"/oname=template.ico\""] {
            if !nsi.contains(part) {
                bail!("{part}");
            }
        }
        Ok(())
    });
    check(report, g, "installer hooks: old installation removed · user data question · settings reset · document icons · guide shortcut", || {
        let include_line = nsi.lines().find(|l| l.starts_with("!include \"") && l.ends_with("hooks.nsh\"")).ok_or_else(|| anyhow::anyhow!("hooks.nsh not included"))?;
        let hooks_path = include_line.trim_start_matches("!include \"").trim_end_matches('"');
        for part in ["!insertmacro NSIS_HOOK_PREINSTALL", "!insertmacro NSIS_HOOK_POSTINSTALL", "!insertmacro NSIS_HOOK_POSTUNINSTALL"] {
            if !nsi.contains(part) {
                bail!("{part}");
            }
        }
        // The question runs from MUI's .onGUIInit: the hooks (and their GUIINIT define) must come before the pages.
        let at = nsi.find(include_line).unwrap_or(0);
        if nsi.find("!insertmacro MUI_PAGE_WELCOME").is_some_and(|p| at > p) {
            bail!("hooks.nsh is included after the first page");
        }
        if nsi.find("!insertmacro MUI_LANGUAGE \"Korean\"").is_some_and(|p| at > p) {
            bail!("hooks.nsh is included after the languages");
        }
        let hooks = std::fs::read(hooks_path)?;
        if hooks.len() < 3 || hooks[..3] != [0xef, 0xbb, 0xbf] {
            bail!("hooks.nsh lost its UTF-8 BOM");
        }
        let text = String::from_utf8_lossy(&hooks).into_owned();
        if !text.contains("!define MUI_CUSTOMFUNCTION_GUIINIT MumGuiInit") {
            bail!("GUIINIT");
        }
        // The data folders the hooks delete are the app's (identifier = BUNDLEID).
        let defines: HashMap<String, String> = nsi
            .lines()
            .filter_map(|l| l.strip_prefix("!define "))
            .filter_map(|l| l.split_once(' '))
            .filter(|(_, v)| v.starts_with('"') && v.ends_with('"') && v.len() >= 2)
            .map(|(k, v)| (k.to_string(), v[1..v.len() - 1].to_string()))
            .collect();
        let id = defines.get("BUNDLEID").ok_or_else(|| anyhow::anyhow!("no BUNDLEID"))?;
        if !text.contains(&format!("\"$APPDATA\\{id}\"")) || !text.contains(&format!("\"$LOCALAPPDATA\\{id}\"")) {
            bail!("data folders of {id}");
        }
        // Its registry keys are the template's.
        fn expand(v: &str, defines: &HashMap<String, String>, depth: usize) -> String {
            let mut out = String::new();
            let mut rest = v;
            while let Some(i) = rest.find("${") {
                out.push_str(&rest[..i]);
                let after = &rest[i + 2..];
                let Some(j) = after.find('}') else { break };
                let key = &after[..j];
                out.push_str(&if depth < 8 { expand(defines.get(key).map(String::as_str).unwrap_or(""), defines, depth + 1) } else { String::new() });
                rest = &after[j + 1..];
            }
            out.push_str(rest);
            out
        }
        for (define, mine) in [("UNINSTKEY", "MUM_UNKEY"), ("MANUPRODUCTKEY", "MUM_PRODKEY")] {
            let prefix = format!("!define /IfNDef {mine} \"");
            let ours = text.lines().find_map(|l| l.trim().strip_prefix(&prefix)).map(|r| r.trim_end_matches('"').to_string()).unwrap_or_default();
            let theirs = expand(defines.get(define).map(String::as_str).unwrap_or(""), &defines, 0);
            if theirs != ours {
                bail!("{mine} \"{ours}\" ≠ {define} \"{theirs}\"");
            }
        }
        // Running copies (any number) are closed by the template too, before files are replaced.
        if !nsi.contains("!insertmacro CheckIfAppIsRunning \"$INSTDIR\\${MAINBINARYNAME}.exe\"") {
            bail!("CheckIfAppIsRunning");
        }
        Ok(())
    });
    // The generated script compiled again on its own, to see makensis warnings (Tauri hides them).
    if let Some(makensis) = makensis() {
        spin("makensis warnings of the installer script…");
        let start = Instant::now();
        let scratch = util::temp_dir("myumlmaker-nsis-")?;
        // Tauri's template includes files from subfolders (pageseinstall.nsh …): copy the whole tree.
        copy_tree(&nsis_dir, &scratch)?;
        let out = util::command(&makensis.to_string_lossy()).args(["-V2".to_string(), scratch.join("installer.nsi").to_string_lossy().into_owned()]).output()?;
        let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        let warnings: Vec<&str> = text.lines().filter(|l| l.to_lowercase().contains("warning") && (l.contains("hooks.nsh") || l.to_lowercase().contains("mum"))).collect();
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        let name = "makensis: the generated installer script compiles again without warnings (hooks.nsh)";
        report(if out.status.success() && warnings.is_empty() { TestResult::pass(g, name, ms) } else { TestResult::fail(g, name, ms, &if out.status.success() { warnings.join("\n") } else { util::tail(&text, 15) }) });
        let _ = std::fs::remove_dir_all(&scratch);
        // The hook logic against a fake installation (never the real installer, never the user's data).
        spin("installer hooks against a fake installation…");
        run_job("hooks", "", Limits { start: Duration::from_secs(60), quiet: Duration::from_secs(300) }, "installer hooks", report, options)?;
    } else {
        report(TestResult::fail(g, "makensis is found (it comes with the first Tauri NSIS build)", 0.0, "no makensis.exe"));
    }
    check(report, g, "documents included: user's guide · tutorial · sample drawings", || {
        for part in ["UsersGuide.html", "UsersGuide.en.html", "Tutorial.html", "Tutorial.en.html", "online-shop.ko.myuml"] {
            if !nsi.contains(part) {
                bail!("{part} is not in the installer");
            }
        }
        Ok(())
    });
    check(report, g, "the installer is copied to the project folder", || {
        let copy = root().join(format!("{NAME}-Setup-{version}.exe"));
        if !copy.is_file() {
            bail!("{}", copy.display());
        }
        if copy.metadata()?.len() != exe.metadata()?.len() {
            bail!("the copy differs from release/");
        }
        Ok(())
    });
    Ok(())
}

/// Copies a folder with its subfolders.
fn copy_tree(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)?.flatten() {
        let path = entry.path();
        if path.is_dir() {
            copy_tree(&path, &to.join(entry.file_name()))?;
        } else if path.is_file() {
            std::fs::copy(&path, to.join(entry.file_name()))?;
        }
    }
    Ok(())
}
