//! The DevTools protocol over a WebSocket, without Playwright or Node: a headless Edge / Chrome with a
//! throw-away profile (the GUI tests, the guide pictures), or the desktop app's WebView2 windows
//! (the desktop tests). A Page evaluates code, sends real mouse and key input and takes pictures.
use crate::util;
use anyhow::{anyhow, bail, Context, Result};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::time::{Duration, Instant};
use tungstenite::{Message, WebSocket};

const BROWSERS: [&str; 9] = [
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

pub fn sleep(ms: u64) {
    std::thread::sleep(Duration::from_millis(ms));
}

/// GET http://127.0.0.1:port/path → body (the DevTools target list).
fn http_get(port: u16, path: &str) -> Result<String> {
    let mut s = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(500))?;
    s.set_read_timeout(Some(Duration::from_secs(5)))?;
    write!(s, "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n")?;
    // The DevTools server keeps the connection open: read the head, then Content-Length bytes.
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        let n = s.read(&mut chunk)?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&buf[..end]).to_ascii_lowercase();
            let length = head.lines().find_map(|l| l.strip_prefix("content-length:").and_then(|v| v.trim().parse::<usize>().ok()));
            if let Some(length) = length {
                if buf.len() >= end + 4 + length {
                    return Ok(String::from_utf8_lossy(&buf[end + 4..end + 4 + length]).into_owned());
                }
            }
        }
    }
    let text = String::from_utf8_lossy(&buf).into_owned();
    Ok(text.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default())
}

/// The page targets on a DevTools port: (id, WebSocket URL).
pub fn targets(port: u16) -> Vec<(String, String)> {
    http_get(port, "/json/list")
        .ok()
        .and_then(|b| serde_json::from_str::<Value>(&b).ok())
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter(|t| t["type"] == "page")
        .filter_map(|t| Some((t["id"].as_str()?.to_string(), t["webSocketDebuggerUrl"].as_str()?.to_string())))
        .collect()
}

pub struct Page {
    ws: WebSocket<TcpStream>,
    next: u64,
    /// Exceptions and console errors the page reported.
    pub errors: Vec<String>,
    pub label: String,
}

impl Page {
    /// Opens a WebSocket to a target.
    pub fn connect(ws_url: &str, label: &str) -> Result<Page> {
        let rest = ws_url.strip_prefix("ws://").ok_or_else(|| anyhow!("not a ws:// address: {ws_url}"))?;
        let host = rest.split('/').next().unwrap_or("");
        let stream = TcpStream::connect(host)?;
        stream.set_read_timeout(Some(Duration::from_secs(120)))?;
        stream.set_nodelay(true)?;
        let (ws, _) = tungstenite::client(ws_url, stream).map_err(|e| anyhow!("WebSocket {ws_url}: {e}"))?;
        let mut page = Page { ws, next: 0, errors: Vec::new(), label: label.to_string() };
        page.send("Runtime.enable", json!({}))?;
        Ok(page)
    }

    fn event(&mut self, v: &Value) {
        match v["method"].as_str() {
            Some("Runtime.exceptionThrown") => {
                let d = &v["params"]["exceptionDetails"];
                let text = d["exception"]["description"].as_str().or(d["text"].as_str()).unwrap_or("exception").to_string();
                self.errors.push(format!("{}{}", if self.label.is_empty() { String::new() } else { format!("{}: ", self.label) }, text));
            }
            Some("Runtime.consoleAPICalled") if v["params"]["type"] == "error" => {
                let args = v["params"]["args"].as_array().cloned().unwrap_or_default();
                let text = args.iter().map(|a| a["value"].as_str().map(String::from).or_else(|| a["description"].as_str().map(String::from)).unwrap_or_else(|| a["value"].to_string())).collect::<Vec<_>>().join(" ");
                self.errors.push(text);
            }
            // "Leave the page?" (unsaved documents) and other native dialogs would block: accept them.
            Some("Page.javascriptDialogOpening") => {
                self.next += 1;
                let msg = json!({ "id": self.next, "method": "Page.handleJavaScriptDialog", "params": { "accept": true } });
                let _ = self.ws.send(Message::text(msg.to_string()));
            }
            _ => {}
        }
    }

    /// A DevTools command; its result (or its error).
    pub fn send(&mut self, method: &str, params: Value) -> Result<Value> {
        self.next += 1;
        let id = self.next;
        self.ws.send(Message::text(json!({ "id": id, "method": method, "params": params }).to_string())).with_context(|| format!("{method}: the page is gone"))?;
        loop {
            let msg = self.ws.read().with_context(|| format!("{method}: no answer"))?;
            let Message::Text(text) = msg else { continue };
            let v: Value = serde_json::from_str(&text)?;
            if v["id"].as_u64() == Some(id) {
                if let Some(e) = v.get("error") {
                    bail!("{method}: {}", e["message"].as_str().unwrap_or("error"));
                }
                return Ok(v["result"].clone());
            }
            if v.get("method").is_some() {
                self.event(&v);
            }
        }
    }

    /// Runs `body` as the body of an async function in the page; its return value (as JSON).
    pub fn eval(&mut self, body: &str) -> Result<Value> {
        let r = self.send("Runtime.evaluate", json!({ "expression": format!("(async () => {{ {body} }})()"), "awaitPromise": true, "returnByValue": true, "userGesture": true }))?;
        if let Some(d) = r.get("exceptionDetails") {
            let text = d["exception"]["description"].as_str().or(d["text"].as_str()).unwrap_or("evaluation failed");
            bail!("{}", text.lines().next().unwrap_or(text));
        }
        Ok(r["result"]["value"].clone())
    }

    /// Waits until `expr` is true in the page.
    pub fn wait_for(&mut self, expr: &str, timeout_ms: u64) -> Result<()> {
        let end = Instant::now() + Duration::from_millis(timeout_ms);
        while Instant::now() < end {
            if let Ok(v) = self.eval(&format!("return Boolean({expr});")) {
                if v.as_bool() == Some(true) {
                    return Ok(());
                }
            }
            sleep(60);
        }
        bail!("timed out waiting for: {expr}")
    }

    /// Navigates and waits until the app has started.
    pub fn goto_app(&mut self, url: &str) -> Result<()> {
        self.send("Page.navigate", json!({ "url": url }))?;
        self.wait_for("document.readyState === 'complete' && window.__app?.ready", 20000).map_err(|e| anyhow!("{e:#}: {}", self.errors.join(" | ")))
    }

    /// A real click with the mouse in the middle of an element.
    pub fn click(&mut self, selector: &str) -> Result<()> {
        let at = self.eval(&format!("const r = document.querySelector({}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];", lit(selector)))?;
        for kind in ["mousePressed", "mouseReleased"] {
            self.send("Input.dispatchMouseEvent", json!({ "type": kind, "x": at[0], "y": at[1], "button": "left", "clickCount": 1 }))?;
        }
        Ok(())
    }

    /// A picture of the page as a PNG file.
    pub fn picture(&mut self, to: &Path) -> Result<()> {
        self.part(to, None)
    }

    /// The same for a part of the page (x, y, width, height, scale); the file name says PNG or WebP.
    pub fn part(&mut self, to: &Path, clip: Option<Value>) -> Result<()> {
        let mut how = if to.extension().is_some_and(|e| e == "webp") { json!({ "format": "webp", "quality": 86 }) } else { json!({ "format": "png" }) };
        if let Some(c) = clip {
            how["clip"] = c;
        }
        let r = self.send("Page.captureScreenshot", how)?;
        std::fs::write(to, decode(r["data"].as_str().unwrap_or(""))?)?;
        Ok(())
    }
}

/// Base64, as the browser sends pictures.
pub fn decode(text: &str) -> Result<Vec<u8>> {
    let code = |c: u8| match c { b'A'..=b'Z' => c - b'A', b'a'..=b'z' => c - b'a' + 26, b'0'..=b'9' => c - b'0' + 52, b'+' => 62, _ => 63 } as u32;
    let mut out = vec![];
    for q in text.trim_end_matches('=').as_bytes().chunks(4) {
        let v = q.iter().fold(0, |v, c| v << 6 | code(*c)) << (6 * (4 - q.len()));
        out.extend(&v.to_be_bytes()[1..q.len()]);
    }
    Ok(out)
}

/// A headless Edge / Chrome with its own throw-away profile; dropped, it closes.
pub struct Browser {
    child: Child,
    profile: PathBuf,
}

impl Browser {
    pub fn launch(width: u32, height: u32) -> Result<(Browser, Page)> { Browser::launch_in("ko", width, height) }
    /// `lang`: how the browser itself writes dates.
    pub fn launch_in(lang: &str, width: u32, height: u32) -> Result<(Browser, Page)> {
        let exe = BROWSERS.iter().find(|p| Path::new(p).exists()).ok_or_else(|| anyhow!("Edge or Chrome is needed"))?;
        // One at a time: two must not find the same port free.
        static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        let port = util::free_port(9500 + (std::process::id() % 300) as u16)?;
        let profile = util::temp_dir("myofficestation-browser")?;
        let child = util::command(exe)
            .args([
                "--headless=new".to_string(),
                format!("--remote-debugging-port={port}"),
                format!("--user-data-dir={}", profile.display()),
                format!("--window-size={width},{height}"),
                format!("--lang={}", if lang == "en" { "en-US" } else { "ko-KR" }),
                format!("--accept-lang={}", if lang == "en" { "en-US" } else { "ko-KR" }),
                "--no-first-run".into(),
                "--no-default-browser-check".into(),
                "--disable-extensions".into(),
                "--disable-sync".into(),
                "about:blank".into(),
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .with_context(|| format!("starting {exe}"))?;
        let browser = Browser { child, profile };
        let end = Instant::now() + Duration::from_secs(15);
        let ws = loop {
            if let Some((_, ws)) = targets(port).into_iter().next() {
                break ws;
            }
            if Instant::now() > end {
                bail!("the headless browser did not start");
            }
            sleep(150);
        };
        let mut page = Page::connect(&ws, "")?;
        page.send("Page.enable", json!({}))?;
        // The window that offers the tutorial would lie over everything; its own test takes this back.
        page.send("Page.addScriptToEvaluateOnNewDocument", json!({ "source": "globalThis.__MYOFFICESTATION_NO_WELCOME__ = true;" }))?;
        page.send("Emulation.setDeviceMetricsOverride", json!({ "width": width, "height": height, "deviceScaleFactor": 1, "mobile": false }))?;
        page.send("Emulation.setFocusEmulationEnabled", json!({ "enabled": true }))?;
        Ok((browser, page))
    }
}

impl Drop for Browser {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        sleep(300);
        let _ = std::fs::remove_dir_all(&self.profile);
    }
}


/// A string as a JavaScript literal.
pub fn lit(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn literals() {
        assert_eq!(lit("a\"b"), "\"a\\\"b\"");
    }
}
