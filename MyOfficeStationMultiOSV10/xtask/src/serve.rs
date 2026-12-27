//! The programs of the station from the sources, for developing and for the tests.
use crate::util;
use anyhow::{bail, Result};
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Stdio};
use std::time::{Duration, Instant};

/// A program that ends when this is dropped.
pub struct Running(pub Child);
impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

pub fn built(name: &str) -> PathBuf {
    std::env::var_os("CARGO_TARGET_DIR").map_or_else(|| util::root().join("target"), PathBuf::from).join("debug").join(format!("{name}{}", std::env::consts::EXE_SUFFIX))
}
pub fn build(packages: &[&str]) -> Result<()> {
    let mut c = util::command("cargo");
    c.args(["build", "--quiet"]);
    for p in packages {
        c.args(["-p", p]);
    }
    if !c.current_dir(util::root()).status()?.success() {
        bail!("{} does not build", packages.join(", "));
    }
    Ok(())
}
pub fn run(name: &str, args: &[&str]) -> Result<Running> { run_with(name, args, &[]) }
fn run_with(name: &str, args: &[&str], env: &[(&str, String)]) -> Result<Running> {
    Ok(Running(util::command(&built(name).to_string_lossy()).args(args).envs(env.iter().map(|(k, v)| (*k, v))).stdin(Stdio::null()).stdout(Stdio::null()).spawn()?))
}
pub fn wait(port: u16) -> Result<()> {
    let end = Instant::now() + Duration::from_secs(20);
    while Instant::now() < end {
        if TcpStream::connect(("127.0.0.1", port)).is_ok() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(40));
    }
    bail!("nothing answers at port {port}")
}
/// Free ports, never the same twice in one run.
pub fn port() -> Result<u16> {
    static NEXT: std::sync::Mutex<u16> = std::sync::Mutex::new(0);
    let mut n = NEXT.lock().unwrap_or_else(|e| e.into_inner());
    if *n == 0 {
        *n = 21_000 + (std::process::id() % 3000) as u16;
    }
    let p = util::free_port(*n)?;
    *n = p + 1;
    Ok(p)
}

/// Server, camera with its test picture and page, with data of their own in a temporary folder.
pub struct Station {
    pub url: String,
    pub camera: String,
    pub server: u16,
    pub terminals: u16,
    parts: Vec<Running>,
    folder: PathBuf,
}
impl Station {
    pub fn start() -> Result<Station> {
        let folder = util::temp_dir("myofficestation-test")?;
        let (server, terminals, page, camera, rtsp) = (port()?, port()?, port()?, port()?, port()?);
        let s = |n: u16| n.to_string();
        let parts = vec![
            // A search finds the camera of the test, and leaves the network it runs in alone.
            run_with("myofficestation-server", &["--data", &folder.to_string_lossy(), "--port", &s(server), "--terminal-host", "127.0.0.1", "--terminal-port", &s(terminals)], &[("MYOFFICESTATION_SEARCH", format!("127.0.0.1:{camera}"))])?,
            run("myofficestation-camera", &["--source", "test", "--name", "Lobby", "--host", "127.0.0.1", "--port", &s(camera), "--rtsp", &s(rtsp), "--password", "camera"])?,
            run("myofficestation-web", &["--port", &s(page), "--server", &format!("http://127.0.0.1:{server}"), "--page", &util::root().join("frontend").to_string_lossy()])?,
        ];
        for p in [server, page, camera] {
            wait(p)?;
        }
        Ok(Station { url: format!("http://127.0.0.1:{page}/"), camera: format!("http://127.0.0.1:{camera}/onvif/device_service"), server, terminals, parts, folder })
    }
}
impl Drop for Station {
    fn drop(&mut self) {
        self.parts.clear();
        let _ = std::fs::remove_dir_all(&self.folder);
    }
}

/// For developing: data stays in station-data/, a reload of the page shows every edit.
pub fn forever(port: Option<u16>) -> Result<()> {
    build(&["station", "cameraapp", "web"])?;
    let root = util::root();
    let data = root.join("station-data");
    let page = port.map_or_else(|| util::free_port(8716), Ok)?;
    let _s = run("myofficestation-server", &["--data", &data.to_string_lossy()])?;
    let _w = run("myofficestation-web", &["--port", &page.to_string(), "--page", &root.join("frontend").to_string_lossy()])?;
    wait(page)?;
    // The camera program with its window; where one runs already, that one comes to the front.
    let _c = Running(util::command(&built("MyOfficeStationCamera").to_string_lossy()).env("MYOFFICESTATION_PAGE", format!("http://127.0.0.1:{page}/")).stdin(Stdio::null()).stdout(Stdio::null()).spawn()?);
    println!("MyOfficeStation: http://127.0.0.1:{page}/  at first admin / admin  (Ctrl+C ends)\nCamera:          http://127.0.0.1:8719/onvif/device_service  user name and password: see its window");
    loop {
        std::thread::park();
    }
}

