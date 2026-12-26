//! The other programs: the server and the camera. They are separate processes; this one starts
//! them where nothing else does, and they end with it (the pipe to them closes).
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const CAMERA_PROGRAM: &str = "MyOfficeStationCamera";
pub const CAMERA: &str = "http://127.0.0.1:8719/onvif/device_service";

#[derive(Serialize, Deserialize, Default, Clone)]
pub struct Choice {
    /// Another computer's server; empty: this computer's own.
    pub server: String,
    /// Its certificate (PEM), when it made one itself: then this one counts and no other.
    #[serde(default)]
    pub certificate: String,
    /// The webcam's camera program runs whenever this program does.
    pub webcam: bool,
}

pub struct Parts {
    folder: PathBuf,
    pub choice: Mutex<Choice>,
    server: Mutex<Option<Child>>,
    camera: Mutex<Option<Child>>,
    ports: (u16, u16),
    begun: Mutex<Instant>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }

/// A program beside this one.
fn beside(name: &str) -> Result<PathBuf, String> { Ok(std::env::current_exe().map_err(|e| e.to_string())?.with_file_name(format!("{name}{}", std::env::consts::EXE_SUFFIX))) }
/// The camera program has an installer of its own: beside this program, or where that one put it.
fn camera_program() -> Result<PathBuf, String> {
    let mut places = vec![beside(CAMERA_PROGRAM)?];
    #[cfg(windows)]
    {
        let file = format!("{CAMERA_PROGRAM}.exe");
        // The installer leaves its folder here.
        for root in [winreg::enums::HKEY_CURRENT_USER, winreg::enums::HKEY_LOCAL_MACHINE] {
            if let Ok(folder) = winreg::RegKey::predef(root).open_subkey(r"Software\SHKWON\MyOfficeStation Camera").and_then(|k| k.get_value::<String, _>("")) { places.push(Path::new(&folder).join(&file)) }
        }
        if let Some(local) = std::env::var_os("LOCALAPPDATA") { places.push(Path::new(&local).join("MyOfficeStation Camera").join(&file)) }
    }
    #[cfg(target_os = "macos")]
    for root in [PathBuf::from("/Applications"), PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join("Applications")] { places.push(root.join("MyOfficeStation Camera.app/Contents/MacOS").join(CAMERA_PROGRAM)) }
    #[cfg(target_os = "linux")]
    places.push(Path::new("/usr/bin").join(CAMERA_PROGRAM));
    first(places).ok_or_else(|| "camera-missing".into())
}
fn first(places: Vec<PathBuf>) -> Option<PathBuf> { places.into_iter().find(|p| p.is_file()) }
/// Without a console window.
fn launch(exe: &Path, args: &[&str]) -> Result<Child, String> {
    let mut c = Command::new(exe);
    c.args(args).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000);
    c.spawn().map_err(|e| format!("{}: {e}", exe.display()))
}

impl Parts {
    /// `ports`: of the API and for terminals.
    pub fn new(folder: PathBuf, ports: (u16, u16)) -> Parts {
        let choice = std::fs::read(folder.join("parts.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Parts { folder, choice: Mutex::new(choice), server: Mutex::new(None), camera: Mutex::new(None), ports, begun: Mutex::new(Instant::now()) }
    }
    pub fn keep(&self, change: impl FnOnce(&mut Choice)) -> Result<(), String> {
        let mut c = lock(&self.choice);
        change(&mut c);
        std::fs::create_dir_all(&self.folder).and_then(|_| std::fs::write(self.folder.join("parts.json"), serde_json::to_vec(&*c).unwrap_or_default())).map_err(|e| e.to_string())
    }
    pub fn base(&self) -> String {
        let c = lock(&self.choice);
        if c.server.is_empty() { format!("http://127.0.0.1:{}", self.ports.0) } else { c.server.clone() }
    }
    fn trust(&self) -> net::client::Trust {
        let c = lock(&self.choice);
        if c.server.is_empty() || c.certificate.is_empty() { net::client::Trust::System } else { net::client::Trust::Only(c.certificate.clone()) }
    }
    /// One that runs already (as a service, say) is used as it is.
    pub fn start_server(&self) -> Result<(), String> {
        if !lock(&self.choice).server.is_empty() || answers(&self.base()) { return Ok(()) }
        let mut s = lock(&self.server);
        if s.as_mut().is_some_and(|c| matches!(c.try_wait(), Ok(None))) { return Ok(()) }
        *lock(&self.begun) = Instant::now();
        let data = self.folder.join("station");
        *s = Some(launch(&beside("myofficestation-server")?, &["--data", &data.to_string_lossy(), "--port", &self.ports.0.to_string(), "--terminal-port", &self.ports.1.to_string(), "--with-parent"])?);
        Ok(())
    }
    /// Asks the server; one that has just been started is given a moment.
    pub fn ask(&self, method: &str, path: &str, body: &str, token: &str) -> Result<(u16, String), String> {
        if !path.bytes().all(|b| b.is_ascii_graphic()) || path.contains("..") { return Err("path".into()) }
        let (url, auth) = (format!("{}/api/{path}", self.base()), format!("Bearer {token}"));
        let trust = self.trust();
        loop {
            match net::client::ask_trusting(method, &url, &[("Authorization", &auth), ("Content-Type", "application/json")], body.as_bytes(), Duration::from_secs(120), &trust) {
                Ok(r) => return Ok((r.status, r.text())),
                Err(e) if lock(&self.begun).elapsed() > Duration::from_secs(12) => return Err(e),
                Err(_) => std::thread::sleep(Duration::from_millis(150)),
            }
        }
    }
    fn camera_folder(&self) -> PathBuf { if crate::test_folder().is_some() { self.folder.join("camera") } else { net::camera_folder() } }
    /// The camera program with its window, small at first. One that runs already is used as it is.
    /// Answers its user name and password: from there on everything goes by ONVIF.
    pub fn start_camera(&self) -> Result<(String, String), String> {
        let ready = || net::client::ask("GET", "http://127.0.0.1:8719/", &[], &[], Duration::from_secs(2), false).is_ok_and(|r| r.status == 200);
        let mut c = lock(&self.camera);
        if !ready() && !c.as_mut().is_some_and(|c| matches!(c.try_wait(), Ok(None))) {
            *c = Some(launch(&camera_program()?, &["--background", "--with-parent"])?);
        }
        // As a face terminal it is no ONVIF camera: it runs, but there is nothing to connect to.
        let folder = self.camera_folder();
        let end = Instant::now() + Duration::from_secs(20);
        while !ready() {
            if is_gate(&folder) { return Err("camera-is-terminal".into()) }
            if Instant::now() > end || c.as_mut().is_some_and(|c| !matches!(c.try_wait(), Ok(None))) { return Err("camera-busy".into()) }
            std::thread::sleep(Duration::from_millis(150));
        }
        Ok(sign_in(&folder))
    }
    /// Brings the camera's window to the front: a second start does that.
    pub fn show_camera(&self) -> Result<(), String> {
        if let Err(e) = self.start_camera() { if e != "camera-is-terminal" { return Err(e) } }
        // It ends by itself at once; waited for, so that nothing of it stays behind.
        let mut c = launch(&camera_program()?, &[])?;
        std::thread::spawn(move || c.wait());
        Ok(())
    }
    pub fn stop_camera(&self) {
        if let Some(mut c) = lock(&self.camera).take() {
            drop(c.stdin.take());
            let _ = c.kill();
            let _ = c.wait();
        }
    }
    pub fn end(&self) {
        self.stop_camera();
        if let Some(mut s) = lock(&self.server).take() {
            // It ends when the pipe closes; killed only if it does not.
            drop(s.stdin.take());
            for _ in 0..30 {
                if !matches!(s.try_wait(), Ok(None)) { return }
                std::thread::sleep(Duration::from_millis(50));
            }
            let _ = s.kill();
        }
    }
}
fn is_gate(folder: &Path) -> bool { std::fs::read(folder.join("camera.json")).ok().and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok()).is_some_and(|v| v["mode"] == "face") }
/// As the camera program keeps them; at first admin and admin.
fn sign_in(folder: &Path) -> (String, String) {
    let v: serde_json::Value = std::fs::read(folder.join("camera.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let g = |k: &str| v[k].as_str().unwrap_or("admin").to_string();
    (g("user"), g("password"))
}
fn answers(base: &str) -> bool { net::client::ask("GET", &format!("{base}/api/state"), &[], &[], Duration::from_secs(2), false).is_ok_and(|r| r.status == 200 && r.text().contains("\"setup\"")) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_camera_is_asked_with_its_own_password() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(sign_in(d.path()), ("admin".into(), "admin".into()));
        std::fs::write(d.path().join("camera.json"), r#"{"user":"door","password":"Better-1"}"#).unwrap();
        assert_eq!(sign_in(d.path()), ("door".into(), "Better-1".into()));
    }
    #[test]
    fn a_program_is_looked_for_in_order() {
        let d = tempfile::tempdir().unwrap();
        let at = |n: &str| d.path().join(n);
        assert_eq!(first(vec![at("a"), at("b")]), None);
        std::fs::write(at("b"), "").unwrap();
        assert_eq!(first(vec![at("a"), at("b"), at("c")]), Some(at("b")));
    }
    #[test]
    fn the_choice_is_kept() {
        let d = tempfile::tempdir().unwrap();
        let p = Parts::new(d.path().into(), (1, 2));
        assert_eq!(p.base(), "http://127.0.0.1:1");
        p.keep(|c| c.server = "https://station.example:8717".into()).unwrap();
        assert_eq!(Parts::new(d.path().into(), (1, 2)).base(), "https://station.example:8717");
        assert!(p.ask("GET", "../x", "", "").is_err());
        // One written before there were certificates.
        std::fs::write(d.path().join("parts.json"), r#"{"server":"https://a","webcam":true}"#).unwrap();
        assert_eq!(Parts::new(d.path().into(), (1, 2)).base(), "https://a");
    }
    #[test]
    fn a_certificate_made_by_the_server_is_trusted_when_given() {
        let made = net::tls::Identity::make().unwrap();
        let secure = std::sync::Arc::new(std::sync::RwLock::new(net::tls::Secure { config: Some(made.config().unwrap()), only: true, near: false }));
        let l = net::http::start_secure("127.0.0.1", 0, std::sync::Arc::new(|_| net::http::Response::text(200, "here")), secure).unwrap();
        let d = tempfile::tempdir().unwrap();
        let p = Parts::new(d.path().into(), (1, 2));
        *lock(&p.begun) = Instant::now() - Duration::from_secs(60);
        p.keep(|c| c.server = format!("https://127.0.0.1:{}", l.port)).unwrap();
        assert!(p.ask("GET", "state", "", "").is_err());
        p.keep(|c| c.certificate = made.certificate.clone()).unwrap();
        assert_eq!(p.ask("GET", "state", "", "").unwrap(), (200, "here".into()));
    }
}
