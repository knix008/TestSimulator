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

#[derive(Clone, Copy, Default)]
pub struct Mods {
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
}

impl Mods {
    pub const NONE: Mods = Mods { ctrl: false, shift: false, alt: false };
    pub const CTRL: Mods = Mods { ctrl: true, shift: false, alt: false };
    pub const SHIFT: Mods = Mods { ctrl: false, shift: true, alt: false };
    pub const CTRL_SHIFT: Mods = Mods { ctrl: true, shift: true, alt: false };
    pub const CTRL_ALT: Mods = Mods { ctrl: true, shift: false, alt: true };
    pub fn bits(self) -> u32 {
        (self.alt as u32) | (self.ctrl as u32) << 1 | (self.shift as u32) << 3
    }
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
        let r = self.send("Runtime.evaluate", json!({ "expression": format!("(async () => {{ {body} }})()"), "awaitPromise": true, "returnByValue": true }))?;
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

    pub fn mouse_event(&mut self, kind: &str, x: f64, y: f64, button: &str, extra: Value) -> Result<()> {
        let mut p = json!({ "type": kind, "x": x, "y": y, "button": button });
        if let (Some(o), Some(e)) = (p.as_object_mut(), extra.as_object()) {
            for (k, v) in e {
                o.insert(k.clone(), v.clone());
            }
        }
        self.send("Input.dispatchMouseEvent", p)?;
        Ok(())
    }

    /// A click: moved there, pressed and released.
    pub fn click_at(&mut self, x: f64, y: f64) -> Result<()> {
        self.mouse_event("mouseMoved", x, y, "none", json!({}))?;
        self.mouse_event("mousePressed", x, y, "left", json!({ "clickCount": 1 }))?;
        self.mouse_event("mouseReleased", x, y, "left", json!({ "clickCount": 1 }))
    }

    /// A press with modifiers (Ctrl = 2, Shift = 8) and its release, without moving first.
    pub fn press_release(&mut self, x: f64, y: f64, button: &str, modifiers: u32) -> Result<()> {
        self.mouse_event("mousePressed", x, y, button, json!({ "clickCount": 1, "modifiers": modifiers }))?;
        self.mouse_event("mouseReleased", x, y, button, json!({ "clickCount": 1, "modifiers": modifiers }))
    }

    /// Clicks the middle of the first element matching `selector` (scrolled into view).
    pub fn click(&mut self, selector: &str) -> Result<()> {
        let sel = serde_json::to_string(selector)?;
        let b = self.eval(&format!("const el = document.querySelector({sel}); if (!el) return null; el.scrollIntoView({{block:'nearest'}}); const r = el.getBoundingClientRect(); return {{ x: r.left + r.width / 2, y: r.top + r.height / 2 }};"))?;
        if b.is_null() {
            bail!("no element: {selector}");
        }
        self.click_at(b["x"].as_f64().unwrap_or(0.0), b["y"].as_f64().unwrap_or(0.0))
    }

    /// A pointer drag with real input: pressed, moved in `steps`, released.
    pub fn drag(&mut self, x1: f64, y1: f64, x2: f64, y2: f64, steps: u32, modifiers: u32) -> Result<()> {
        self.mouse_event("mouseMoved", x1, y1, "none", json!({ "modifiers": modifiers }))?;
        self.mouse_event("mousePressed", x1, y1, "left", json!({ "clickCount": 1, "modifiers": modifiers }))?;
        for i in 1..=steps {
            let t = i as f64 / steps as f64;
            self.mouse_event("mouseMoved", x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, "left", json!({ "buttons": 1, "modifiers": modifiers }))?;
        }
        self.mouse_event("mouseReleased", x2, y2, "left", json!({ "clickCount": 1, "modifiers": modifiers }))?;
        sleep(60);
        Ok(())
    }

    /// A key press (key down and up) with modifiers.
    pub fn key(&mut self, key: &str, mods: Mods) -> Result<()> {
        let code_of = |k: &str| -> u32 {
            match k {
                "Enter" => 13,
                "Escape" => 27,
                "Tab" => 9,
                "Backspace" => 8,
                "Delete" => 46,
                "ArrowDown" => 40,
                "ArrowUp" => 38,
                "ArrowLeft" => 37,
                "ArrowRight" => 39,
                "F1" => 112,
                "F5" => 116,
                "F11" => 122,
                "Alt" => 18,
                _ => k.chars().next().map(|c| c.to_ascii_uppercase() as u32).unwrap_or(0),
            }
        };
        let single = key.chars().count() == 1;
        let code = if single {
            let c = key.chars().next().unwrap();
            if c.is_ascii_digit() {
                format!("Digit{c}")
            } else {
                format!("Key{}", c.to_ascii_uppercase())
            }
        } else {
            key.to_string()
        };
        let base = json!({ "key": key, "code": code, "modifiers": mods.bits(), "windowsVirtualKeyCode": code_of(key) });
        let mut down = base.clone();
        down["type"] = json!("rawKeyDown");
        self.send("Input.dispatchKeyEvent", down)?;
        let mut up = base;
        up["type"] = json!("keyUp");
        self.send("Input.dispatchKeyEvent", up)?;
        Ok(())
    }

    /// Typed text (as an input method would insert it).
    pub fn type_text(&mut self, text: &str) -> Result<()> {
        self.send("Input.insertText", json!({ "text": text }))?;
        Ok(())
    }

    /// A picture of the page (or of `clip`: x, y, width, height) as PNG or WebP bytes.
    pub fn screenshot(&mut self, format: &str, clip: Option<(f64, f64, f64, f64)>) -> Result<Vec<u8>> {
        let mut p = json!({ "format": format });
        if format == "webp" || format == "jpeg" {
            p["quality"] = json!(82);
        }
        if let Some((x, y, w, h)) = clip {
            p["clip"] = json!({ "x": x, "y": y, "width": w, "height": h, "scale": 1 });
        }
        let r = self.send("Page.captureScreenshot", p)?;
        base64_decode(r["data"].as_str().unwrap_or(""))
    }

    pub fn save_screenshot(&mut self, file: &Path) -> Result<()> {
        let bytes = self.screenshot("png", None)?;
        std::fs::create_dir_all(file.parent().unwrap())?;
        std::fs::write(file, bytes)?;
        Ok(())
    }

    /// Navigates and waits until the app has started.
    pub fn goto_app(&mut self, url: &str) -> Result<()> {
        self.send("Page.navigate", json!({ "url": url }))?;
        self.wait_for("document.readyState === 'complete' && window.__mysvgeditor && window.__mysvgeditorBooted && document.querySelector('#menubar .menubar-item')", 15000)
    }
}

pub fn base64_decode(s: &str) -> Result<Vec<u8>> {
    let mut table = [255u8; 256];
    for (i, c) in b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".iter().enumerate() {
        table[*c as usize] = i as u8;
    }
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut buf, mut bits) = (0u32, 0);
    for &c in s.as_bytes() {
        if c == b'=' || c.is_ascii_whitespace() {
            continue;
        }
        let v = table[c as usize];
        if v == 255 {
            bail!("bad base64");
        }
        buf = buf << 6 | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    Ok(out)
}

/// A headless Edge / Chrome with its own throw-away profile; dropped, it closes.
pub struct Browser {
    child: Child,
    profile: PathBuf,
}

impl Browser {
    pub fn launch(width: u32, height: u32) -> Result<(Browser, Page)> {
        let exe = BROWSERS.iter().find(|p| Path::new(p).exists()).ok_or_else(|| anyhow!("Edge or Chrome is needed"))?;
        let port = util::free_port(9500 + (std::process::id() % 300) as u16)?;
        let profile = util::temp_dir("mysvgeditor-browser")?;
        let child = util::command(exe)
            .args([
                "--headless=new".to_string(),
                format!("--remote-debugging-port={port}"),
                format!("--user-data-dir={}", profile.display()),
                format!("--window-size={width},{height}"),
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
        page.send("Emulation.setDeviceMetricsOverride", json!({ "width": width, "height": height, "deviceScaleFactor": 1, "mobile": false }))?;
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

/// JavaScript text from a template: @1 … @9 replaced by the arguments (in order, highest first so
/// @1 does not eat @10).
pub fn js(template: &str, args: &[&dyn std::fmt::Display]) -> String {
    let mut s = template.to_string();
    for (i, a) in args.iter().enumerate().rev() {
        s = s.replace(&format!("@{}", i + 1), &a.to_string());
    }
    s
}

/// A string as a JavaScript literal.
pub fn lit(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into())
}

/// Reading numbers, flags and text out of a page's answer.
pub trait Get {
    fn n(&self, key: &str) -> f64;
    fn t(&self, key: &str) -> bool;
    fn s(&self, key: &str) -> String;
}

impl Get for Value {
    fn n(&self, key: &str) -> f64 {
        self[key].as_f64().unwrap_or(f64::NAN)
    }
    fn t(&self, key: &str) -> bool {
        match &self[key] {
            Value::Bool(b) => *b,
            Value::Null => false,
            Value::Number(n) => n.as_f64().unwrap_or(0.0) != 0.0,
            Value::String(s) => !s.is_empty(),
            _ => true,
        }
    }
    fn s(&self, key: &str) -> String {
        match &self[key] {
            Value::String(s) => s.clone(),
            Value::Null => String::new(),
            v => v.to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn templates_and_base64() {
        assert_eq!(js("a(@1, @2) @1", &[&1, &"x"]), "a(1, x) 1");
        assert_eq!(base64_decode("aGVsbG8=").unwrap(), b"hello");
        assert_eq!(lit("a\"b"), "\"a\\\"b\"");
    }
}
