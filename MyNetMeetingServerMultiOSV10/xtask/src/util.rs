use anyhow::{bail, Context, Result};
use std::path::{Path, PathBuf};
use std::process::Command;

/// The project's root folder.
pub fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf()
}

/// A program, found the way the shell would (cargo.exe, node.exe …).
pub fn command(program: &str) -> Command {
    let mut c = Command::new(program);
    c.current_dir(root());
    c
}

pub fn run(cmd: &mut Command) -> Result<()> {
    let status = cmd.status().with_context(|| format!("starting {cmd:?}"))?;
    if !status.success() {
        bail!("{cmd:?} failed ({status})");
    }
    Ok(())
}

/// Copies a folder's files over another's: only those that differ are written, and what is no longer in
/// the first goes from the second. (Emptied and filled again, dist/ broke a build reading it meanwhile.)
pub fn sync_dir(from: &Path, to: &Path, skip: &dyn Fn(&Path) -> bool) -> Result<usize> {
    std::fs::create_dir_all(to)?;
    let mut names = Vec::new();
    let mut n = 0;
    if from.exists() {
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            let path = entry.path();
            if skip(&path) {
                continue;
            }
            let target = to.join(entry.file_name());
            names.push(entry.file_name());
            if path.is_dir() {
                n += sync_dir(&path, &target, skip)?;
            } else {
                put(&target, &std::fs::read(&path)?)?;
                n += 1;
            }
        }
    }
    keep_only(to, &names)?;
    Ok(n)
}

/// Writes a file unless it has that content already.
pub fn put(path: &Path, bytes: &[u8]) -> Result<()> {
    if std::fs::read(path).is_ok_and(|old| old == bytes) {
        return Ok(());
    }
    retry(|| std::fs::write(path, bytes)).with_context(|| format!("writing {}", path.display()))
}

/// A virus scanner or the search index may have a file open for a moment just after it was written:
/// tried again for five seconds before it is an error.
fn retry(work: impl Fn() -> std::io::Result<()>) -> std::io::Result<()> {
    let end = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        match work() {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound && std::time::Instant::now() < end => std::thread::sleep(std::time::Duration::from_millis(100)),
            done => return done,
        }
    }
}

/// Removes everything in a folder but the named entries.
pub fn keep_only(dir: &Path, names: &[std::ffi::OsString]) -> Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        if !names.contains(&entry.file_name()) {
            let path = entry.path();
            retry(|| if path.is_dir() { std::fs::remove_dir_all(&path) } else { std::fs::remove_file(&path) }).with_context(|| format!("removing {}", path.display()))?;
        }
    }
    Ok(())
}

pub fn version() -> String {
    let text = std::fs::read_to_string(root().join("Cargo.toml")).unwrap_or_default();
    text.lines()
        .skip_while(|l| !l.starts_with("[workspace.package]"))
        .find_map(|l| l.strip_prefix("version = ").map(|v| v.trim_matches('"').to_string()))
        .unwrap_or_else(|| "0.0.0".into())
}

fn git(args: &[&str]) -> Option<String> {
    let out = command("git").args(args).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// yyyy-mm-dd of today (UTC).
pub fn today() -> String {
    let unix = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let days = (unix / 86_400) as i64 + 719_468;
    let era = days.div_euclid(146_097);
    let doe = days.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

/// buildinfo.js: the version, date and commit shown in About.
pub fn build_info_js() -> String {
    let info = serde_json::json!({ "version": version(), "date": today(), "commit": git(&["rev-parse", "--short", "HEAD"]).unwrap_or_default() });
    // The desktop app sets its own (with the system) before the page loads: that one wins.
    format!("globalThis.__MYMEET_BUILD__ = {{ ...{info}, ...(globalThis.__MYMEET_BUILD__ ?? {{}}) }};\n")
}

/// The Edge or Chrome program, for the browser tests and the pictures.
pub fn browser() -> Option<PathBuf> {
    let candidates: &[&str] = if cfg!(windows) {
        &[
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        ]
    } else if cfg!(target_os = "macos") {
        &["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
    } else {
        &["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"]
    };
    if let Ok(p) = std::env::var("MYMEET_BROWSER") {
        return Some(PathBuf::from(p));
    }
    candidates.iter().map(PathBuf::from).find(|p| p.exists())
}

/// Where cargo builds: CARGO_TARGET_DIR when set (a separate folder while a copy of the debug build is running), target/ otherwise.
pub fn target_dir() -> PathBuf {
    std::env::var_os("CARGO_TARGET_DIR").map(PathBuf::from).unwrap_or_else(|| root().join("target"))
}

/// The server's GUI: its pages (index.html, src/, assets/, doc/) and its desktop app (src-tauri/).
pub fn gui() -> PathBuf {
    root().join("gui")
}

/// The headless server in target/<profile>/.
pub fn server_exe(profile: &str) -> PathBuf {
    target_dir().join(profile).join(if cfg!(windows) { "mymeetserver.exe" } else { "mymeetserver" })
}

/// The server with its window in target/<profile>/.
pub fn app_exe(profile: &str) -> PathBuf {
    target_dir().join(profile).join(if cfg!(windows) { "MyNetMeetingServer.exe" } else { "MyNetMeetingServer" })
}
