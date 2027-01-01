//! Runs a job page (xtask/page/runner.html?job=…) in a headless Edge / Chrome and hands its messages
//! to the caller as they come: { type: 'result' | 'log' | 'spin' | 'done', … }. The page reaches this
//! computer through the server's /__host/ calls (host.rs); here we only start it, listen and stop it.
use crate::host::Events;
use crate::serve::{self, Site};
use crate::util;
use anyhow::{anyhow, bail, Result};
use serde_json::Value;
use std::process::{Child, Stdio};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

struct Browser {
    child: Child,
    profile: std::path::PathBuf,
}

impl Drop for Browser {
    fn drop(&mut self) {
        util::kill_tree(self.child.id());
        let _ = self.child.wait();
        // The browser lets go of its profile a moment after it ends.
        for _ in 0..10 {
            if std::fs::remove_dir_all(&self.profile).is_ok() || !self.profile.exists() {
                break;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    }
}

/// How long the page may stay silent before the job counts as stuck.
pub struct Limits {
    /// Until the page's first message (it has loaded its modules).
    pub start: Duration,
    /// Between two messages.
    pub quiet: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Limits { start: Duration::from_secs(60), quiet: Duration::from_secs(600) }
    }
}

/// Runs `job` (with `params`, already URL-encoded "&key=value" pairs) and calls `on` for every
/// message until the page says it is done. Its "done" message is returned.
pub fn run(job: &str, params: &str, limits: Limits, on: &mut dyn FnMut(&Value)) -> Result<Value> {
    let (tx, rx) = channel::<Value>();
    let events: Events = Arc::new(Mutex::new(Some(tx)));
    let server = serve::start(Site::Sources { tests: true }, 0, Some(Arc::clone(&events)))?;
    let url = format!("{}__xtask/runner.html?job={job}{params}", server.url);
    let profile = util::temp_dir("mymeshmaker-xtask-")?;
    let exe = util::browser()?;
    // No sync and no extensions: Edge signs in with the Windows account and an extension once opened
    // its welcome tab in front of the page (the page went hidden and stopped drawing).
    let child = util::command(&exe.to_string_lossy())
        .args([
            "--headless=new".to_string(),
            format!("--user-data-dir={}", profile.display()),
            "--window-size=1500,950".into(),
            "--no-first-run".into(),
            "--no-default-browser-check".into(),
            "--disable-sync".into(),
            "--disable-extensions".into(),
            "--disable-features=Translate".into(),
            "--disable-background-timer-throttling".into(),
            "--disable-renderer-backgrounding".into(),
            "--autoplay-policy=no-user-gesture-required".into(),
            // The examples are drawn in this page (WebGL).
            "--use-angle=default".into(),
            "--enable-unsafe-swiftshader".into(),
            url,
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| anyhow!("starting {}: {e}", exe.display()))?;
    let _browser = Browser { child, profile };
    let mut started = false;
    let mut last = Instant::now();
    loop {
        let limit = if started { limits.quiet } else { limits.start };
        match rx.recv_timeout(Duration::from_millis(500)) {
            Ok(message) => {
                started = true;
                last = Instant::now();
                if message.get("type").and_then(Value::as_str) == Some("done") {
                    events.lock().unwrap().take();
                    return Ok(message);
                }
                on(&message);
            }
            Err(RecvTimeoutError::Timeout) => {
                if last.elapsed() > limit {
                    events.lock().unwrap().take();
                    if started {
                        bail!("the {job} page said nothing for {} s", limit.as_secs());
                    }
                    bail!("the {job} page did not start within {} s (a module failed to load?)", limit.as_secs());
                }
            }
            Err(RecvTimeoutError::Disconnected) => bail!("the {job} page's connection ended"),
        }
    }
}
