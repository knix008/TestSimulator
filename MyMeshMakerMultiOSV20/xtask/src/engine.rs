//! `cargo xtask engine`: the local engine for the web version, started as the desktop app starts its
//! own (src-tauri/launcher); both share one engine folder.
use crate::util::{self, root};
use anyhow::{anyhow, bail, Result};
use mymeshmaker_launcher as launcher;
use std::path::PathBuf;
use std::process::{Child, Stdio};

pub struct Options {
    pub home: PathBuf,
    pub port: u16,
    pub host: String,
}

/// --home <folder>  --port <n> (57670)  --host <address> (127.0.0.1)
pub fn options(args: &[String]) -> Result<Options> {
    let mut o = Options { home: launcher::engine_home(), port: launcher::DEFAULT_PORT, host: "127.0.0.1".into() };
    let mut args = args.iter();
    while let Some(a) = args.next() {
        let mut value = || args.next().ok_or_else(|| anyhow!("{a} needs a value"));
        match a.as_str() {
            "--home" => o.home = std::path::absolute(value()?)?,
            "--port" => o.port = value()?.parse().map_err(|_| anyhow!("--port needs a number"))?,
            "--host" => o.host = value()?.clone(),
            other => bail!("unknown option {other} (--home, --port, --host)"),
        }
    }
    Ok(o)
}

fn say(level: &str, text: &str) {
    println!("[engine] {}{text}", if level == "info" { "" } else { "! " });
}

/// Runs the engine until it ends; its exit code.
pub fn run(o: &Options) -> Result<i32> {
    std::fs::create_dir_all(&o.home)?;
    say("info", &format!("Engine folder: {}", o.home.display()));
    let uv = launcher::ensure_uv(&say, &o.home).map_err(|e| anyhow!(e))?;
    let py = launcher::ensure_venv(&say, &o.home, &uv).map_err(|e| anyhow!(e))?;
    loop {
        let code = launcher::command(&py, &uv, &o.home, &root().join("engine"), Some(&o.host), o.port).status()?.code().unwrap_or(0);
        if code != launcher::RESTART_EXIT_CODE {
            return Ok(code);
        }
        say("info", "Restarting the engine …");
    }
}

/// An engine for a test; it ends with this value.
pub struct Running {
    pub url: String,
    child: Option<Child>,
}

impl Drop for Running {
    fn drop(&mut self) {
        if let Some(child) = &mut self.child {
            util::kill_tree(child.id());
            let _ = child.wait();
        }
    }
}

fn state(url: &str) -> Option<String> {
    let health: serde_json::Value = ureq::get(&format!("{url}/api/health")).timeout(std::time::Duration::from_secs(5)).call().ok()?.into_json().ok()?;
    (health["service"] == "mymeshmaker").then(|| health["state"].as_str().unwrap_or("").to_string())
}

/// The engine of ENGINE_URL or of the usual port; else the installed one, started on a free port.
/// Err(reason) when there is none: nothing is installed for a test.
pub fn for_tests() -> Result<Running, String> {
    let given = std::env::var("ENGINE_URL").ok();
    let url = given.clone().unwrap_or_else(|| format!("http://127.0.0.1:{}", launcher::DEFAULT_PORT));
    if state(&url).is_some() {
        return Ok(Running { url, child: None });
    }
    if given.is_some() {
        return Err(format!("no engine answers at {url}"));
    }
    let home = launcher::engine_home();
    let py = launcher::venv_python(&home.join("venv"));
    if !py.is_file() || !home.join("install-state.json").is_file() {
        return Err("the engine is not installed (cargo xtask engine installs it)".into());
    }
    let uv = launcher::ensure_uv(&|_, _| {}, &home)?;
    let port = util::any_port().map_err(|e| e.to_string())?;
    let child = launcher::command(&py, &uv, &home, &root().join("engine"), None, port).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
    let running = Running { url: format!("http://127.0.0.1:{port}"), child: Some(child) };
    for _ in 0..180 {
        if state(&running.url).as_deref() == Some("ready") {
            return Ok(running);
        }
        std::thread::sleep(std::time::Duration::from_secs(1));
    }
    Err("the engine did not become ready within 3 minutes".into())
}

/// A Python with the engine's libraries for its unit tests: ENGINE_PYTHON, the engine's own, else one with NumPy.
pub fn python() -> Option<PathBuf> {
    let own = launcher::venv_python(&launcher::engine_home().join("venv"));
    if let Some(p) = std::env::var_os("ENGINE_PYTHON").map(PathBuf::from).into_iter().chain([own]).find(|p| p.is_file()) {
        return Some(p);
    }
    let check = "import sys, importlib.util as u; sys.exit(sys.version_info < (3, 10) or not u.find_spec('numpy'))";
    ["python3", "python"].iter().find(|p| util::command(p).args(["-c", check]).stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())).map(PathBuf::from)
}
