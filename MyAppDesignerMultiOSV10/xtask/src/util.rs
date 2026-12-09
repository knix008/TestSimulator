//! Shared helpers: the project's folders, its version, the build info the page shows, copying
//! folders, running commands, finding a free port and a browser.
use anyhow::{bail, Context, Result};
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const NAME: &str = "MyAppDesigner";

/// The project folder (the parent of xtask/).
pub fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().expect("xtask lives in the project").to_path_buf()
}

/// The version of the app: src-tauri/Cargo.toml's [package] version (Tauri reads it from there too).
pub fn version() -> Result<String> {
    let text = std::fs::read_to_string(root().join("src-tauri").join("Cargo.toml"))?;
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') && line != "[package]" {
            break;
        }
        if let Some(rest) = line.strip_prefix("version") {
            if let Some(v) = rest.trim().strip_prefix('=') {
                return Ok(v.trim().trim_matches('"').to_string());
            }
        }
    }
    bail!("no version in src-tauri/Cargo.toml")
}

/// The short commit id, or "unknown".
pub fn commit() -> String {
    Command::new("git")
        .args(["rev-parse", "--short", "HEAD"])
        .current_dir(root())
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_else(|| "unknown".into())
}

/// Now as an ISO 8601 UTC time ("2026-12-01T09:30:00Z").
pub fn iso_now() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let (days, rest) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", rest / 3600, rest / 60 % 60, rest % 60)
}

/// buildinfo.js: the version, build time, commit and kind of build for the page (About window).
pub fn build_info_js(profile: &str) -> Result<String> {
    let info = serde_json::json!({ "version": version()?, "date": iso_now(), "commit": commit(), "profile": profile });
    Ok(format!("// Written by `cargo xtask`: what the About window shows.\nwindow.__MYAPPDESIGNER_BUILD__ = {info};\n"))
}

/// Copies a folder (recursively), skipping paths `skip` says no to.
pub fn copy_dir(from: &Path, to: &Path, skip: &dyn Fn(&Path) -> bool) -> Result<usize> {
    let mut n = 0;
    std::fs::create_dir_all(to)?;
    let Ok(entries) = std::fs::read_dir(from) else { return Ok(0) };
    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        if skip(&path) {
            continue;
        }
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            n += copy_dir(&path, &target, skip)?;
        } else {
            std::fs::copy(&path, &target).with_context(|| format!("copying {}", path.display()))?;
            n += 1;
        }
    }
    Ok(n)
}

/// Runs a command, its output shown; fails when it fails.
pub fn run(program: &str, args: &[&str], cwd: &Path) -> Result<()> {
    let status = command(program).args(args).current_dir(cwd).status().with_context(|| format!("starting {program}"))?;
    if !status.success() {
        bail!("{program} {} failed ({status})", args.join(" "));
    }
    Ok(())
}

/// A command with this workspace's stray variables removed (ELECTRON_RUN_AS_NODE must not reach the app).
pub fn command(program: &str) -> Command {
    let mut c = Command::new(program);
    c.env_remove("ELECTRON_RUN_AS_NODE");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // No console window flashing up for helpers started from a test page.
        if program.eq_ignore_ascii_case("powershell.exe") || program.eq_ignore_ascii_case("taskkill") {
            c.creation_flags(0x0800_0000);
        }
    }
    c
}

fn busy(addr: SocketAddr) -> bool {
    if TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok() {
        return true;
    }
    match TcpListener::bind(addr) {
        Ok(_) => false,
        // No IPv6 on this computer: nothing can listen there either.
        Err(e) => !matches!(e.kind(), std::io::ErrorKind::AddrNotAvailable) && e.raw_os_error() != Some(10047) && e.raw_os_error() != Some(97),
    }
}

/// The first port from `base` up that nothing uses on 127.0.0.1 nor on ::1 (another program's
/// server may listen on IPv6 only), so the app always loads its own page.
pub fn free_port(base: u16) -> Result<u16> {
    for port in base..base.saturating_add(200) {
        if !busy(SocketAddr::from((Ipv4Addr::LOCALHOST, port))) && !busy(SocketAddr::from((Ipv6Addr::LOCALHOST, port))) {
            return Ok(port);
        }
    }
    bail!("no free port in {base}–{}", base + 199)
}

/// Any free port (the system picks it).
pub fn any_port() -> Result<u16> {
    Ok(TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?.local_addr()?.port())
}

/// Is something listening on host:port?
pub fn port_open(host: &str, port: u16) -> bool {
    let ip = if host == "localhost" { "127.0.0.1" } else { host };
    ip.parse::<std::net::IpAddr>().is_ok_and(|ip| TcpStream::connect_timeout(&SocketAddr::new(ip, port), Duration::from_millis(400)).is_ok())
}

/// A throw-away folder under the system's temporary folder.
pub fn temp_dir(prefix: &str) -> Result<PathBuf> {
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("{prefix}{}-{stamp}", std::process::id()));
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// Microsoft Edge or Google Chrome (the tests and the tutorial drive one headless).
pub fn browser() -> Result<PathBuf> {
    let candidates = [
        "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
        "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
        "C:/Program Files/Google/Chrome/Application/chrome.exe",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/usr/bin/google-chrome",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/usr/bin/microsoft-edge",
    ];
    candidates.iter().map(PathBuf::from).find(|p| p.exists()).context("Microsoft Edge or Google Chrome is needed (none found)")
}

/// Ends a process and every process it started.
pub fn kill_tree(pid: u32) {
    if cfg!(windows) {
        let _ = command("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status();
    } else {
        let _ = Command::new("pkill").args(["-KILL", "-P", &pid.to_string()]).status();
        let _ = Command::new("kill").args(["-KILL", &pid.to_string()]).status();
    }
}

/// The last `n` non-empty lines of `text`.
pub fn tail(text: &str, n: usize) -> String {
    let lines: Vec<&str> = text.lines().map(str::trim_end).filter(|l| !l.is_empty()).collect();
    lines[lines.len().saturating_sub(n)..].join("\n")
}
