use crate::util::{self, root};
use anyhow::{bail, Context, Result};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::time::{Duration, Instant};

/// Removes a folder of made files. A virus scanner or the search index may have one of them open for
/// a moment just after it was written: tried again for five seconds before it is an error.
fn remove_made(dir: &Path) -> std::io::Result<()> {
    let end = Instant::now() + Duration::from_secs(5);
    loop {
        match std::fs::remove_dir_all(dir) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) if Instant::now() >= end => return Err(e),
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
}

/// gui/dist/: index.html, src/, assets/, doc/ and buildinfo.js — the GUI's pages as they are (ES
/// modules, no bundling). The desktop app carries gui/dist/ inside; the headless server builds the same
/// files in (build.rs) and serves them at /admin/.
pub fn web() -> Result<usize> {
    let gui = util::gui();
    if !gui.join("assets").join("icon-256.png").exists() {
        crate::icons::icons()?;
    }
    let dist = gui.join("dist");
    if dist.exists() {
        remove_made(&dist).context("removing gui/dist/ (is a file in it open?)")?;
    }
    std::fs::create_dir_all(&dist)?;
    let none = |_: &Path| false;
    std::fs::copy(gui.join("index.html"), dist.join("index.html"))?;
    let mut n = 1;
    n += util::copy_dir(&gui.join("src"), &dist.join("src"), &none)?;
    let big = |p: &Path| p.extension().is_some_and(|e| e == "mp4" || e == "webm");
    n += util::copy_dir(&gui.join("assets"), &dist.join("assets"), &big)?;
    n += util::copy_dir(&gui.join("doc"), &dist.join("doc"), &big)?;
    let info = util::build_info_js();
    std::fs::write(dist.join("buildinfo.js"), &info)?;
    // The development pages (served from the sources) get one too.
    std::fs::write(gui.join("buildinfo.js"), &info)?;
    n += 1;
    println!("[web] gui/dist/: {n} files");
    Ok(n)
}

/// The server with its window, from the sources (debug).
pub fn start() -> Result<()> {
    web()?;
    util::run(util::command("cargo").args(["run", "-p", "mynetmeeting-server-app"]))
}

/// The headless server from the sources (debug), with whatever arguments follow.
pub fn serve(args: &[String]) -> Result<()> {
    util::run(util::command("cargo").args(["run", "-p", "mymeetserver", "--"]).args(args))
}

/// A throw-away headless server for the tests and the pictures: a free port, loopback only, an empty
/// data folder, the admin password `test-admin`. It stops when dropped.
pub struct TestServer {
    child: Child,
    pub port: u16,
    pub dir: PathBuf,
}

pub const TEST_ADMIN_PASSWORD: &str = "test-admin";

impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

pub fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map(|a| a.port()).unwrap_or(47900)
}

pub fn test_server(tag: &str) -> Result<TestServer> {
    util::run(util::command("cargo").args(["build", "-p", "mymeetserver", "--quiet"])).context("building the server")?;
    let dir = std::env::temp_dir().join(format!("mymeetserver-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir)?;
    let port = free_port();
    let exe = util::server_exe("debug");
    let child = util::command(&exe.to_string_lossy())
        .args(["--port", &port.to_string(), "--local", "--quiet", "--name", "Test server", "--admin-password", TEST_ADMIN_PASSWORD, "--sip-port", "0", "--h323-port", "0"])
        // The documents' pictures show meetings that people without an account started.
        .args(if tag == "shots" { &["--accounts", "on"][..] } else { &[] })
        .arg("--data")
        .arg(dir.join("server"))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .with_context(|| format!("starting {}", exe.display()))?;
    let server = TestServer { child, port, dir };
    let deadline = Instant::now() + Duration::from_secs(20);
    while std::net::TcpStream::connect(("127.0.0.1", port)).is_err() {
        if Instant::now() > deadline {
            bail!("the server did not open port {port}");
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Ok(server)
}

fn host_kind() -> &'static str {
    if cfg!(windows) {
        "win"
    } else if cfg!(target_os = "macos") {
        "mac"
    } else {
        "linux"
    }
}

/// The installer for this computer's system (`win`, `mac`, `linux`; `all` = this system) with the
/// server and its window, plus the headless server (mymeetserver) for computers without a desktop;
/// both copied to the project root (they are in .gitignore there).
pub fn build(kind: &str) -> Result<()> {
    let root = root();
    let kind = if kind == "all" { host_kind() } else { kind };
    if kind != host_kind() {
        bail!("installers for '{kind}' are made on that system (this one makes '{}')", host_kind());
    }
    if !util::gui().join("src-tauri").join("icons").join("icon.ico").exists() {
        crate::icons::icons()?;
    }
    let bundles = match kind {
        "win" => "nsis",
        "mac" => "app,dmg",
        _ => "deb,rpm,appimage",
    };
    util::run(util::command("cargo").args(["tauri", "build", "--bundles", bundles]).current_dir(util::gui().join("src-tauri")))?;
    util::run(util::command("cargo").args(["build", "--release", "-p", "mymeetserver"]))?;
    let mut copied = Vec::new();
    let bundle = util::target_dir().join("release").join("bundle");
    for dir in ["nsis", "dmg", "deb", "rpm", "appimage"] {
        let Ok(entries) = std::fs::read_dir(bundle.join(dir)) else { continue };
        for e in entries.flatten() {
            let p = e.path();
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
            if ["exe", "dmg", "deb", "rpm", "AppImage"].contains(&ext) {
                let to = root.join(e.file_name());
                std::fs::copy(&p, &to)?;
                copied.push(to);
            }
        }
    }
    let headless = util::server_exe("release");
    let to = root.join(headless.file_name().unwrap());
    std::fs::copy(&headless, &to)?;
    copied.push(to);
    for p in &copied {
        let size = std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
        println!("[build] {}  ({:.1} MB)", p.file_name().unwrap().to_string_lossy(), size as f64 / 1_048_576.0);
    }
    Ok(())
}

/// The documents' pictures (gui/doc/images/ko, gui/doc/images/en): the admin console of a throw-away
/// server with meetings in it, taken by test/doc-images.mjs.
pub fn shots() -> Result<()> {
    let browser = util::browser().context("no Edge or Chrome found (set MYMEET_BROWSER)")?;
    let server = test_server("shots")?;
    util::run(
        util::command("node")
            .arg(root().join("test").join("doc-images.mjs"))
            .env("MYMEET_BROWSER", &browser)
            .env("MYMEET_BASE", format!("http://127.0.0.1:{}", server.port))
            .env("MYMEET_ADMIN_PASSWORD", TEST_ADMIN_PASSWORD),
    )
}
