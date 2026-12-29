//! Shared helpers: the project's folders, its version, the build info the page shows, copying
//! folders, running commands and finding a free port.
use anyhow::{bail, Context, Result};
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const NAME: &str = "MyDraftCAD";

/// The project folder (the parent of xtask/).
pub fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().expect("xtask lives in the project").to_path_buf()
}

/// The version of the program, from the workspace.
pub fn version() -> Result<String> {
    let text = std::fs::read_to_string(root().join("Cargo.toml"))?;
    for line in text.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("version") {
            if let Some(v) = rest.trim().strip_prefix('=') {
                return Ok(v.trim().trim_matches('"').to_string());
            }
        }
    }
    bail!("no version in Cargo.toml")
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

/// Copies a folder (recursively), skipping names `skip` says no to.
pub fn copy_dir(from: &Path, to: &Path, skip: &dyn Fn(&Path) -> bool) -> Result<usize> {
    let mut n = 0;
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from).with_context(|| format!("reading {}", from.display()))? {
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

/// Runs a command in the project folder, its output shown; fails when it fails.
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

/// A throw-away folder under the system's temporary folder.
pub fn temp_dir(prefix: &str) -> Result<PathBuf> {
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    // Two threads can ask within one tick of the clock.
    static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("{prefix}-{}-{stamp}-{n}", std::process::id()));
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}
