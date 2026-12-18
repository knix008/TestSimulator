use crate::util::{self, root};
use anyhow::{bail, Context, Result};
use std::io::Write;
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

/// dist/: index.html, manifest.webmanifest, sw.js, src/, assets/, doc/ and buildinfo.js — the pages as they are (ES modules, no
/// bundling). The desktop app carries dist/ inside; the meeting server serves the same files (--web-root).
pub fn web(zip: bool) -> Result<usize> {
    let root = root();
    if !root.join("assets").join("icon-256.png").exists() {
        crate::icons::icons()?;
    }
    let dist = root.join("dist");
    if dist.exists() {
        remove_made(&dist).context("removing dist/ (is a file in it open?)")?;
    }
    std::fs::create_dir_all(&dist)?;
    let none = |_: &Path| false;
    std::fs::copy(root.join("index.html"), dist.join("index.html"))?;
    // The installed web app: its manifest and the worker that keeps its files.
    std::fs::copy(root.join("manifest.webmanifest"), dist.join("manifest.webmanifest"))?;
    std::fs::copy(root.join("sw.js"), dist.join("sw.js"))?;
    let mut n = 1;
    n += util::copy_dir(&root.join("src"), &dist.join("src"), &none)?;
    let big = |p: &Path| p.extension().is_some_and(|e| e == "mp4" || e == "webm");
    n += util::copy_dir(&root.join("assets"), &dist.join("assets"), &big)?;
    n += util::copy_dir(&root.join("doc"), &dist.join("doc"), &big)?;
    let info = util::build_info_js();
    std::fs::File::create(dist.join("buildinfo.js"))?.write_all(info.as_bytes())?;
    // The development pages (served from the sources) get one too.
    std::fs::write(root.join("buildinfo.js"), &info)?;
    n += 1;
    println!("[web] dist/: {n} files");
    if zip {
        let out = root.join(format!("MyNetMeetingClient-Web_{}.zip", util::version()));
        zip_dir(&dist, &out)?;
        println!("[web] {}", out.display());
    }
    Ok(n)
}

fn zip_dir(dir: &Path, out: &Path) -> Result<()> {
    let file = std::fs::File::create(out)?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    fn add(zip: &mut zip::ZipWriter<std::fs::File>, base: &Path, dir: &Path, options: zip::write::SimpleFileOptions) -> Result<()> {
        let mut entries: Vec<_> = std::fs::read_dir(dir)?.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let path = entry.path();
            let name = path.strip_prefix(base)?.to_string_lossy().replace('\\', "/");
            if path.is_dir() {
                zip.add_directory(format!("{name}/"), options)?;
                add(zip, base, &path, options)?;
            } else {
                zip.start_file(name, options)?;
                zip.write_all(&std::fs::read(&path)?)?;
            }
        }
        Ok(())
    }
    add(&mut zip, dir, dir, options)?;
    zip.finish()?;
    Ok(())
}

/// The desktop app from the sources (debug); `--fake-media` gives it a test camera and microphone.
pub fn start(fake_media: bool) -> Result<()> {
    web(false)?;
    let mut cmd = util::command("cargo");
    cmd.args(["run", "-p", "mynetmeeting-app"]);
    if fake_media {
        cmd.env("MYMEET_FAKE_MEDIA", "1");
    }
    // Its own settings folder: the run from the sources does not use or change the installed copy's settings
    // and sign-ins. MYMEET_CONFIG_DIR given by the caller wins.
    if std::env::var_os("MYMEET_CONFIG_DIR").is_none() {
        let dir = dev_config_dir();
        println!("Settings of this run: {}", dir.display());
        cmd.env("MYMEET_CONFIG_DIR", dir);
    }
    util::run(&mut cmd)
}

/// The run from the sources keeps its settings here, apart from the installed app's.
fn dev_config_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from))
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
        .unwrap_or_else(std::env::temp_dir);
    base.join("MyNetMeeting-dev")
}

/// The meeting server (../MyNetMeetingServerMultiOSV10, built there) with these pages as its web client, on port 47800.
pub fn serve() -> Result<()> {
    let _ = std::fs::write(root().join("buildinfo.js"), util::build_info_js());
    let dir = util::server_dir();
    util::run(util::command("cargo").current_dir(&dir).env_remove("CARGO_TARGET_DIR").args(["build", "--quiet"]))?;
    util::run(util::command(&util::server_exe("debug").to_string_lossy()).arg("--web-root").arg(root()))
}

/// A throw-away meeting server for the tests and the pictures: ../MyNetMeetingServerMultiOSV10 built on its own, a free
/// port, loopback only, an empty data folder, these pages as its web client. It stops when dropped.
pub struct TestServer {
    child: Child,
    pub port: u16,
    /// The server's SIP port (UDP) for the phone tests.
    pub sip_port: u16,
    pub h323_port: u16,
    /// Where the server looks for its AI service (the tests' stand-in listens there).
    pub ai_port: u16,
    pub dir: PathBuf,
}

impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

pub fn test_server(tag: &str) -> Result<TestServer> {
    let server_dir = util::server_dir();
    if !server_dir.join("Cargo.toml").exists() {
        bail!("the server project is not at {}", server_dir.display());
    }
    util::run(util::command("cargo").current_dir(&server_dir).env_remove("CARGO_TARGET_DIR").args(["build", "--quiet"])).context("building ../MyNetMeetingServerMultiOSV10")?;
    let _ = std::fs::write(root().join("buildinfo.js"), util::build_info_js());
    let dir = std::env::temp_dir().join(format!("mymeet-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir)?;
    let port = std::net::TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map(|a| a.port()).unwrap_or(47900);
    let sip_port = std::net::UdpSocket::bind("127.0.0.1:0").and_then(|s| s.local_addr()).map(|a| a.port()).unwrap_or(47960);
    let h323_port = std::net::TcpListener::bind("127.0.0.1:0").and_then(|s| s.local_addr()).map(|a| a.port()).unwrap_or(47961);
    let ai_port = std::net::TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map(|a| a.port()).unwrap_or(47961);
    let exe = util::server_exe("debug");
    let child = util::command(&exe.to_string_lossy())
        .args(["--port", &port.to_string(), "--local", "--quiet", "--name", "Test server", "--sip-port", &sip_port.to_string(), "--h323-port", &h323_port.to_string()])
        // Anyone may start meetings (the feature tests); the sign-in test turns "required" on itself.
        .args(["--accounts", "on"])
        // The doc pictures show the built-in summary (no AI service there).
        .args(if tag == "shots" { vec![] } else { vec!["--ai-url".to_string(), format!("http://127.0.0.1:{ai_port}/v1"), "--ai-model".into(), "test-model".into()] })
        .arg("--data")
        .arg(dir.join("server"))
        .arg("--web-root")
        .arg(root())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .with_context(|| format!("starting {}", exe.display()))?;
    let server = TestServer { child, port, sip_port, h323_port, ai_port, dir };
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

/// The installer for this computer's system (`win`, `mac`, `linux`; `all` = this system + web),
/// copied to the project root (it is in .gitignore there). The meeting server is its own project
/// (../MyNetMeetingServerMultiOSV10: `cargo build --release` there).
pub fn build(kind: &str) -> Result<()> {
    let root = root();
    let kind = if kind == "all" { host_kind() } else { kind };
    if kind == "web" {
        web(true)?;
        return Ok(());
    }
    if kind != host_kind() {
        bail!("installers for '{kind}' are made on that system (this one makes '{}')", host_kind());
    }
    if !root.join("src-tauri").join("icons").join("icon.ico").exists() {
        crate::icons::icons()?;
    }
    let bundles = match kind {
        "win" => "nsis",
        "mac" => "app,dmg",
        _ => "deb,rpm,appimage",
    };
    util::run(util::command("cargo").args(["tauri", "build", "--bundles", bundles]).current_dir(root.join("src-tauri")))?;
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
    for p in &copied {
        let size = std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
        println!("[build] {}  ({:.1} MB)", p.file_name().unwrap().to_string_lossy(), size as f64 / 1_048_576.0);
    }
    Ok(())
}

/// The documents' pictures (doc/images/ko, doc/images/en): real screens of a meeting of three on a
/// throw-away server, taken by test/doc-images.mjs.
pub fn shots() -> Result<()> {
    let browser = util::browser().context("no Edge or Chrome found (set MYMEET_BROWSER)")?;
    let server = test_server("shots")?;
    util::run(util::command("node").arg(root().join("test").join("doc-images.mjs")).env("MYMEET_BROWSER", &browser).env("MYMEET_BASE", format!("http://127.0.0.1:{}", server.port)))
}
