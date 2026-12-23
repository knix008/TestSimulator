//! The web version started for the tests and the guide's pictures: `mysecuritychecker-web --no-login` with
//! its page from the sources and a mailbox of its own in a throw-away folder.
use crate::util::{self, root};
use anyhow::{bail, Result};
use std::path::PathBuf;
use std::process::{Child, Stdio};
use std::time::{Duration, Instant};

pub struct WebServer {
    child: Child,
    data: PathBuf,
    pub url: String,
}

impl WebServer {
    pub fn start() -> Result<WebServer> {
        let out = util::command("cargo").args(["build", "--quiet", "-p", "secserver"]).current_dir(root()).stdout(Stdio::piped()).stderr(Stdio::piped()).output()?;
        if !out.status.success() {
            bail!("the web server does not build: {}", String::from_utf8_lossy(&out.stderr).lines().find(|l| l.starts_with("error")).unwrap_or("cargo build failed"));
        }
        let port = util::free_port(8620 + (std::process::id() % 200) as u16)?;
        let data = util::temp_dir("mysecuritychecker-web")?;
        let target = std::env::var_os("CARGO_TARGET_DIR").map(PathBuf::from).unwrap_or_else(|| root().join("target"));
        let exe = target.join("debug").join(format!("mysecuritychecker-web{}", std::env::consts::EXE_SUFFIX));
        let child = util::command(&exe.to_string_lossy())
            .args(["--no-login", "--no-open", "--port", &port.to_string(), "--data", &data.to_string_lossy(), "--source", &root().to_string_lossy()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        let server = WebServer { child, data, url: format!("http://127.0.0.1:{port}/") };
        let end = Instant::now() + Duration::from_secs(20);
        while std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(300)).is_err() {
            if Instant::now() > end {
                bail!("the web server did not start");
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        Ok(server)
    }
}

impl Drop for WebServer {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_dir_all(&self.data);
    }
}
