//! `cargo xtask video [--lang ko|en] [--preview <folder>]`: the tutorial video. test/tutorial-video.js says what happens; here
//! a real mouse and keyboard do it in a headless Edge / Chrome, whose own pictures (never the screen's)
//! become MySecurityChecker-Tutorial.mp4 in the project folder. The sentence of each step stands in a
//! strip below the picture. `--preview` saves one picture for each step instead, without waiting.
use crate::cdp::{self, lit, Browser, Page};
use crate::util::{self, root};
use crate::webserver::WebServer;
use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

// 1920×1080: the program at 1600×810, a fifth larger so that it reads well, and the strip.
const WIDTH: u32 = 1600;
const HEIGHT: u32 = 810;
const SCALE: f64 = 1.2;
const STRIP: u32 = 108;

/// The mouse pointer, the ring of a click and the frame around what is meant. A page shot has none.
const HANDS: &str = r##"
(() => {
  const add = (css) => { const el = document.createElement('div'); el.style.cssText = `position:fixed;pointer-events:none;z-index:2147483647;${css}`; return el; };
  const start = () => {
    const frame = add('border:3px solid #f59e0b;border-radius:10px;box-shadow:0 0 0 4px rgba(245,158,11,.25);display:none;box-sizing:border-box');
    const hand = add('width:26px;height:26px;left:-50px;top:-50px;background:center/contain no-repeat');
    hand.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2l15 11.500-6.600.9 3.900 7.200-2.900 1.500-3.800-7.300L4 20.500z" fill="#111" stroke="#fff" stroke-width="1.500" stroke-linejoin="round"/></svg>';
    const ring = add('width:36px;height:36px;border-radius:50%;border:4px solid #2563eb;box-sizing:border-box;opacity:0');
    document.documentElement.append(frame, ring, hand);
    const at = (e) => { hand.style.left = `${e.clientX - 4}px`; hand.style.top = `${e.clientY - 2}px`; };
    addEventListener('mousemove', at, true);
    addEventListener('mousedown', (e) => { at(e); ring.style.left = `${e.clientX - 18}px`; ring.style.top = `${e.clientY - 18}px`; ring.animate([{ opacity: 1, transform: 'scale(.4)' }, { opacity: 0, transform: 'scale(1.6)' }], { duration: 600, easing: 'ease-out' }); }, true);
    globalThis.__frame = (r) => { frame.style.display = r ? 'block' : 'none'; if (r) { frame.style.left = `${Math.max(2, r.left - 6)}px`; frame.style.top = `${Math.max(2, r.top - 6)}px`; frame.style.width = `${Math.min(innerWidth - 4, r.width + 12)}px`; frame.style.height = `${Math.min(innerHeight - Math.max(2, r.top - 6) - 2, r.height + 12)}px`; } };
  };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
})();"##;

struct Film {
    page: Page,
    strip: Page,
    /// What the script is told (webserver::given).
    given: String,
    folder: PathBuf,
    /// The time in the video, not on the wall: a move is drawn picture by picture and plays smoothly.
    clock: f64,
    /// (file, seconds from the beginning).
    frames: Vec<(String, f64)>,
    strips: Vec<(String, f64)>,
    last: String,
    mouse: (f64, f64),
    /// Without waiting, a picture for each step.
    quick: bool,
}

pub fn video(args: &[String]) -> Result<()> {
    let value = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    let preview = value("--preview").map(PathBuf::from);
    let languages = match value("--lang") { Some(l) => vec![l], None => vec!["ko".into(), "en".into()] };
    if preview.is_none() && util::command("ffmpeg").arg("-version").output().is_err() { bail!("ffmpeg is needed to make the video: https://ffmpeg.org") }
    // Both at once: each has its own server, browser and data.
    let results: Vec<Result<()>> = std::thread::scope(|s| {
        let work: Vec<_> = languages.iter().enumerate().map(|(i, l)| {
            let preview = preview.clone();
            s.spawn(move || { cdp::sleep(i as u64 * 4000); film(l, preview.as_deref()).with_context(|| format!("the video ({l})")) })
        }).collect();
        work.into_iter().map(|w| w.join().unwrap_or_else(|_| bail!("the recorder stopped"))).collect()
    });
    results.into_iter().collect()
}

fn film(language: &str, preview: Option<&Path>) -> Result<()> {
    let server = WebServer::start()?;
    let (_browser, mut page) = Browser::launch(WIDTH, HEIGHT)?;
    let (_other, mut strip) = Browser::launch(1920, STRIP)?;
    page.send("Emulation.setDeviceMetricsOverride", json!({ "width": WIDTH, "height": HEIGHT, "deviceScaleFactor": SCALE, "mobile": false }))?;
    // "Save" in a browser is a download: none is written.
    page.send("Page.setDownloadBehavior", json!({ "behavior": "deny" }))?;
    page.send("Page.addScriptToEvaluateOnNewDocument", json!({ "source": HANDS }))?;
    strip.eval("document.body.innerHTML = '<div id=a><b></b><p></p></div>'; const s = document.createElement('style'); s.textContent = 'body{margin:0;background:#0f172a;color:#fff;font-family:\"Malgun Gothic\",\"Apple SD Gothic Neo\",\"Noto Sans CJK KR\",sans-serif}#a{height:108px;display:flex;align-items:center;gap:28px;padding:0 40px;box-sizing:border-box}b{flex:none;font-size:23px;color:#5eead4;max-width:380px}p{margin:0;font-size:29px;line-height:1.35;word-break:keep-all}'; document.head.append(s); return true;")?;
    let folder = util::temp_dir("mysecuritychecker-film")?;
    let mut f = Film { page, strip, given: crate::webserver::given(&server.data)?, folder: folder.clone(), clock: 0.0, frames: vec![], strips: vec![], last: String::new(), mouse: (WIDTH as f64 * 0.6, HEIGHT as f64 * 0.7), quick: preview.is_some() };
    let made = f.all(&server.url, language, preview).and_then(|()| if preview.is_some() { Ok(()) } else { f.write(language) });
    let _ = std::fs::remove_dir_all(&folder);
    made
}

impl Film {
    fn open(&mut self, url: &str, language: &str) -> Result<()> {
        self.page.goto_app(url)?;
        self.page.eval(&format!("{} return true;", self.given))?;
        self.page.eval(&format!("__mysecuritychecker.updateSettings({{ language: {}, theme: 'light', transition: 'none' }}); return true;", lit(language)))?;
        cdp::sleep(500);
        self.page.eval("globalThis.__film = await import(new URL('/test/tutorial-video.js', location.origin).href); return true;")?;
        Ok(())
    }

    fn all(&mut self, url: &str, language: &str, preview: Option<&Path>) -> Result<()> {
        self.open(url, language)?;
        self.page.eval("await __film.prepare(); return true;")?;
        let steps = self.page.eval("return __film.steps();")?;
        let steps = steps.as_array().context("no steps")?.clone();
        for (n, s) in steps.iter().enumerate() {
            let (chapter, words) = (s[0].as_str().unwrap_or(""), s[1].as_str().unwrap_or(""));
            println!("  {language} {:2}/{} {chapter} · {words}", n + 1, steps.len());
            self.page.eval("globalThis.__frame?.(null); return true;")?;
            self.say(chapter, words)?;
            let from = self.clock;
            for a in s[2].as_array().into_iter().flatten() {
                self.act(a, url, language).with_context(|| format!("step {} ({words}): {a}", n + 1))?;
            }
            // Long enough to read the sentence and see what happened.
            let each = if language == "ko" { 95 } else { 52 };
            let read = 1.8 + words.chars().count() as f64 * each as f64 / 1000.0;
            self.hold(Duration::from_secs_f64((read - (self.clock - from)).max(1.0)))?;
            if let Some(p) = preview {
                cdp::sleep(250);
                self.shot(0.0)?;
                let to = p.join(language);
                std::fs::create_dir_all(&to)?;
                std::fs::copy(self.folder.join(&self.frames.last().context("no picture")?.0), to.join(format!("{:02}.jpg", n + 1)))?;
            }
        }
        if !self.page.errors.is_empty() { bail!("the page reported: {}", self.page.errors.join(" · ")) }
        Ok(())
    }

    fn say(&mut self, chapter: &str, words: &str) -> Result<()> {
        self.strip.eval(&format!("document.querySelector('b').textContent = {}; document.querySelector('p').textContent = {}; await document.fonts.ready; return true;", lit(chapter), lit(words)))?;
        let shot = self.strip.send("Page.captureScreenshot", json!({ "format": "png" }))?;
        let name = format!("s{:03}.png", self.strips.len());
        std::fs::write(self.folder.join(&name), crate::shots::base64(shot["data"].as_str().context("no strip")?)?)?;
        self.strips.push((name, self.clock));
        Ok(())
    }

    /// A picture of the page now, standing for `time` seconds; whether it differs from the last one.
    fn shot(&mut self, time: f64) -> Result<bool> {
        let at = self.clock;
        self.clock += time;
        let shot = self.page.send("Page.captureScreenshot", json!({ "format": "jpeg", "quality": 92, "optimizeForSpeed": true }))?;
        let data = shot["data"].as_str().context("no picture")?;
        if data != self.last {
            let name = format!("f{:05}.jpg", self.frames.len());
            std::fs::write(self.folder.join(&name), crate::shots::base64(data)?)?;
            self.frames.push((name, at));
            self.last = data.to_string();
            return Ok(true);
        }
        Ok(false)
    }
    fn hold(&mut self, time: Duration) -> Result<()> {
        if self.quick { return Ok(()) }
        let end = self.clock + time.as_secs_f64();
        let mut still = 0;
        while self.clock < end {
            still = if self.shot(0.1)? { 0 } else { still + 1 };
            // Nothing has moved for a while: the rest of the time looks the same.
            if still > 8 { self.clock = self.clock.max(end) }
        }
        Ok(())
    }

    fn mouse(&mut self, kind: &str, buttons: u32) -> Result<()> {
        let (x, y) = self.mouse;
        self.page.send("Input.dispatchMouseEvent", json!({ "type": kind, "x": x, "y": y, "button": if kind == "mouseMoved" { "none" } else { "left" }, "buttons": buttons, "clickCount": u32::from(kind != "mouseMoved") }))?;
        Ok(())
    }
    fn go(&mut self, sel: &str) -> Result<()> {
        self.until(sel, true)?;
        let to = self.page.eval(&format!("return __film.place({});", lit(sel)))?;
        let (x, y) = (to["x"].as_f64().context("no place")?, to["y"].as_f64().context("no place")?);
        let from = self.mouse;
        let far = ((x - from.0).powi(2) + (y - from.1).powi(2)).sqrt();
        let time = if self.quick { 0.0 } else { 0.35 + far / 1700.0 };
        let began = self.clock;
        loop {
            let t = if time == 0.0 { 1.0 } else { ((self.clock - began + 0.04) / time).min(1.0) };
            let e = t * t * (3.0 - 2.0 * t);
            self.mouse = (from.0 + (x - from.0) * e, from.1 + (y - from.1) * e);
            self.mouse("mouseMoved", 0)?;
            if !self.quick { self.shot(0.04)?; }
            if t >= 1.0 { return Ok(()) }
        }
    }
    fn click(&mut self, sel: &str) -> Result<()> {
        self.go(sel)?;
        self.hold(Duration::from_millis(250))?;
        self.mouse("mousePressed", 1)?;
        self.hold(Duration::from_millis(70))?;
        self.mouse("mouseReleased", 0)?;
        self.hold(Duration::from_millis(350))
    }
    fn until(&mut self, sel: &str, there: bool) -> Result<()> {
        let end = Instant::now() + Duration::from_secs(30);
        while self.page.eval(&format!("return __film.seen({});", lit(sel)))?.as_bool() != Some(there) {
            if Instant::now() > end { bail!("waited in vain for {sel}") }
            if self.quick { cdp::sleep(40) } else { self.shot(0.1)?; }
        }
        Ok(())
    }
    fn key(&mut self, text: &str) -> Result<()> {
        let bits = text.split('+').rev().skip(1).map(|m| match m { "Alt" => 1, "Ctrl" => 2, "Shift" => 8, _ => 0 }).sum::<u32>();
        let k = text.rsplit('+').next().unwrap_or("").to_string();
        let code = k.bytes().next().unwrap_or(0) as u32;
        for kind in ["rawKeyDown", "keyUp"] {
            self.page.send("Input.dispatchKeyEvent", json!({ "type": kind, "modifiers": bits, "key": k.to_lowercase(), "code": format!("Key{k}"), "windowsVirtualKeyCode": code }))?;
        }
        self.hold(Duration::from_millis(400))
    }

    fn act(&mut self, a: &Value, url: &str, language: &str) -> Result<()> {
        let sel = a[1].as_str().unwrap_or("");
        match a[0].as_str().unwrap_or("") {
            "hold" => self.hold(Duration::from_millis(a[1].as_u64().unwrap_or(0)))?,
            "wait" => self.until(sel, true)?,
            "gone" => self.until(sel, false)?,
            "move" => self.go(sel)?,
            "click" => self.click(sel)?,
            "key" => self.key(sel)?,
            "show" => {
                self.until(sel, true)?;
                self.page.eval(&format!("__frame(__film.place({})); return true;", lit(sel)))?;
            }
            "scroll" => {
                self.until(sel, true)?;
                self.page.eval(&format!("return Boolean(__film.place({}));", lit(sel)))?;
            }
            "scroll-by" => {
                let (all, parts) = (a[1].as_f64().unwrap_or(0.0), if self.quick { 1 } else { 30 });
                for _ in 0..parts {
                    self.page.eval(&format!("scrollBy(0, {}); return true;", all / parts as f64))?;
                    if !self.quick { self.shot(0.04)?; }
                }
            }
            "type" => {
                self.click(sel)?;
                self.page.eval("document.activeElement.select?.(); return true;")?;
                for c in a[2].as_str().unwrap_or("").chars() {
                    self.page.send("Input.insertText", json!({ "text": c.to_string() }))?;
                    self.hold(Duration::from_millis(45))?;
                }
            }
            "run" => {
                // Started, not waited for: pictures go on meanwhile.
                self.page.eval(&format!("globalThis.__act = 'busy'; Promise.resolve(__film.acts[{}]()).then(() => {{ __act = 'done'; }}, (e) => {{ __act = String(e?.message ?? e); }}); return true;", lit(sel)))?;
                loop {
                    let state = self.page.eval("return globalThis.__act;")?;
                    match state.as_str() {
                        Some("busy") => if self.quick { cdp::sleep(40) } else { self.shot(0.1)?; },
                        Some("done") => break,
                        other => bail!("{}", other.unwrap_or("the act was lost")),
                    }
                }
            }
            "report" => {
                let html = self.page.eval("return await __film.report();")?;
                let file = self.folder.join("report.html");
                std::fs::write(&file, html.as_str().context("no report")?)?;
                self.page.send("Page.navigate", json!({ "url": format!("file:///{}", file.display().to_string().replace('\\', "/")) }))?;
                self.page.wait_for("document.readyState === 'complete' && document.querySelector('h1') && globalThis.__frame", 15000)?;
            }
            "home" => {
                self.open(url, language)?;
                self.page.eval("await __mysecuritychecker.showMain(); return true;")?;
            }
            other => bail!("no such act: {other}"),
        }
        Ok(())
    }

    fn write(&mut self, language: &str) -> Result<()> {
        let end = self.clock;
        let list = |of: &[(String, f64)]| {
            let mut t = String::from("ffconcat version 1.0\n");
            for (i, (name, at)) in of.iter().enumerate() {
                let from = if i == 0 { 0.0 } else { *at };
                t.push_str(&format!("file '{name}'\nduration {:.4}\n", of.get(i + 1).map_or(end, |n| n.1) - from));
            }
            // The last one again, or its time is lost.
            if let Some(l) = of.last() { t.push_str(&format!("file '{}'\n", l.0)) }
            t
        };
        std::fs::write(self.folder.join("frames.txt"), list(&self.frames))?;
        std::fs::write(self.folder.join("strips.txt"), list(&self.strips))?;
        let name = if language == "ko" { "MySecurityChecker-Tutorial.mp4".to_string() } else { format!("MySecurityChecker-Tutorial.{language}.mp4") };
        let out = root().join(&name);
        let height = (HEIGHT as f64 * SCALE).round();
        let done = util::command("ffmpeg")
            .args(["-y", "-loglevel", "error", "-f", "concat", "-i", "frames.txt", "-f", "concat", "-i", "strips.txt", "-filter_complex"])
            .arg(format!("[0:v]fps=30,scale=1920:{height}:out_range=tv,setsar=1,format=yuv420p[a];[1:v]fps=30,scale=1920:{STRIP}:out_range=tv,setsar=1,format=yuv420p[b];[a][b]vstack[v]"))
            .args(["-map", "[v]", "-t", &format!("{end:.2}"), "-c:v", "libx264", "-preset", "medium", "-crf", "21", "-pix_fmt", "yuv420p", "-color_range", "tv", "-movflags", "+faststart"])
            .arg(&out)
            .current_dir(&self.folder)
            .output()?;
        if !done.status.success() { bail!("ffmpeg: {}", String::from_utf8_lossy(&done.stderr)) }
        println!("\n{name}  {}:{:02}  {:.1} MB  ({} pictures)", end as u64 / 60, end as u64 % 60, std::fs::metadata(&out)?.len() as f64 / 1e6, self.frames.len());
        Ok(())
    }
}
