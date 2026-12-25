//! The web version started for the tests and the guide's pictures: `mysecuritychecker-web --no-login` with
//! its page from the sources and its data in a throw-away folder; and a stand-in for an AI service.
use crate::util::{self, root};
use anyhow::{bail, Result};
use std::path::PathBuf;
use std::process::{Child, Stdio};
use std::time::{Duration, Instant};

pub struct WebServer {
    child: Child,
    pub data: PathBuf,
    pub url: String,
}

impl WebServer {
    pub fn start() -> Result<WebServer> {
        let out = util::command("cargo").args(["build", "--quiet", "-p", "secserver"]).current_dir(root()).stdout(Stdio::piped()).stderr(Stdio::piped()).output()?;
        if !out.status.success() {
            bail!("the web server does not build: {}", String::from_utf8_lossy(&out.stderr).lines().find(|l| l.starts_with("error")).unwrap_or("cargo build failed"));
        }
        // One at a time until it listens: two that start together would choose the same port and share one server.
        static STARTING: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _one = STARTING.lock().unwrap_or_else(|e| e.into_inner());
        let port = util::free_port(8620 + (std::process::id() % 200) as u16)?;
        let data = util::temp_dir("mysecuritychecker-web")?;
        let target = std::env::var_os("CARGO_TARGET_DIR").map(PathBuf::from).unwrap_or_else(|| root().join("target"));
        let exe = target.join("debug").join(format!("mysecuritychecker-web{}", std::env::consts::EXE_SUFFIX));
        let child = util::command(&exe.to_string_lossy())
            .args(["--no-login", "--no-open", "--port", &port.to_string(), "--data", &data.to_string_lossy(), "--source", &root().to_string_lossy()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        let mut server = WebServer { child, data, url: format!("http://127.0.0.1:{port}/") };
        let end = Instant::now() + Duration::from_secs(20);
        while std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(300)).is_err() {
            if Instant::now() > end || server.child.try_wait()?.is_some() {
                bail!("the web server did not start");
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        // Another program may have taken the port in the meantime.
        std::thread::sleep(Duration::from_millis(150));
        if server.child.try_wait()?.is_some() {
            bail!("the web server did not start: port {port} is taken");
        }
        Ok(server)
    }
}

/// A stand-in for an AI service on this computer (the way Ollama speaks): it gives one written answer,
/// and a verdict where a form is asked for. Lives until the tool ends. Answers its address.
pub fn fake_ai() -> Result<String> {
    use std::io::{BufRead, BufReader, Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    let url = format!("http://{}", listener.local_addr()?);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut reader = BufReader::new(stream);
            let mut length = 0;
            let mut line = String::new();
            while reader.read_line(&mut line).is_ok_and(|n| n > 2) {
                if let Some(n) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = n.trim().parse().unwrap_or(0);
                }
                line.clear();
            }
            let mut body = vec![0; length];
            let _ = reader.read_exact(&mut body);
            let asked: serde_json::Value = serde_json::from_slice(&body).unwrap_or_default();
            let korean = asked["messages"][0]["content"].as_str().is_some_and(|s| s.contains("Korean"));
            let text = match (asked["format"].is_object(), korean) {
                (true, true) => r#"{"verdict":"false","reason":"시험용 자료에 적힌 값으로 보입니다."}"#,
                (true, false) => r#"{"verdict":"false","reason":"It looks like a value in test data."}"#,
                (false, true) => "**왜 위험한가**\n\n- 바깥에서 온 값이 그대로 쓰입니다\n- 공격자가 뜻을 바꿀 수 있습니다\n\n**고치는 순서**\n\n1. 값을 따로 넘기는 방식으로 바꿉니다\n2. 고친 뒤 다시 검사합니다\n\n`<img src=x>` 같은 글자는 글자로만 보입니다.",
                _ => "**Why it matters**\n\n- A value from outside is used as it is\n- An attacker can change its meaning\n\n**What to do**\n\n1. Pass the value separately\n2. Check again afterwards\n\nText such as `<img src=x>` stays text.",
            };
            let answer = serde_json::json!({ "message": { "content": text }, "done_reason": "stop", "models": [{ "name": "one" }, { "name": "two" }] }).to_string();
            let _ = write!(reader.get_mut(), "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{answer}", answer.len());
        }
    });
    Ok(url)
}

/// Results databases with nine months of made-up checks: `folder`/history-ko.db and -en.db.
fn histories(folder: &std::path::Path) -> Result<()> {
    let out = util::command("cargo").args(["build", "--quiet", "-p", "seccore", "--example", "history"]).current_dir(root()).output()?;
    if !out.status.success() { bail!("the example `history` does not build: {}", String::from_utf8_lossy(&out.stderr)) }
    let target = std::env::var_os("CARGO_TARGET_DIR").map(PathBuf::from).unwrap_or_else(|| root().join("target"));
    let exe = target.join("debug").join("examples").join(format!("history{}", std::env::consts::EXE_SUFFIX));
    for language in ["ko", "en"] {
        let out = util::command(&exe.to_string_lossy()).arg(folder.join(format!("history-{language}.db"))).arg(root().join("test").join("sample-app")).arg(language).output()?;
        if !out.status.success() { bail!("no history: {}", String::from_utf8_lossy(&out.stderr)) }
    }
    Ok(())
}

/// What test/checks.js and test/guide-shots.js are told: the sample project's folder, a throw-away folder
/// for project files and results databases (in `data`, removed with it) and the AI stand-in.
pub fn given(data: &std::path::Path) -> Result<String> {
    let work = data.join("work");
    std::fs::create_dir_all(&work)?;
    // Not in `work`: a test watches that folder for changes.
    let stored = data.join("stored");
    std::fs::create_dir_all(&stored)?;
    histories(&stored)?;
    let stored = stored.to_string_lossy().replace('\\', "/");
    let work = work.to_string_lossy().replace('\\', "/");
    let sample = root().join("test").join("sample-app").to_string_lossy().replace('\\', "/");
    Ok(format!("globalThis.__sampleApp = {}; globalThis.__work = {}; globalThis.__stored = {}; globalThis.__fakeAi = {};", crate::cdp::lit(&sample), crate::cdp::lit(&work), crate::cdp::lit(&stored), crate::cdp::lit(&fake_ai()?)))
}

impl Drop for WebServer {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_dir_all(&self.data);
    }
}
