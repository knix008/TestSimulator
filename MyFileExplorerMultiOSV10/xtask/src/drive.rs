//! Starts the real program with a settings folder of its own and drives it over src/remote.rs.
//! Its windows are never shown unless asked for, and nothing outside its folder is touched.

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use tempfile::TempDir;

const PATIENCE: Duration = Duration::from_secs(8);

/// Waits for something to come true, and panics when it does not.
pub fn until<T>(what: &str, mut look: impl FnMut() -> Option<T>) -> T {
  let began = Instant::now();
  loop {
    if let Some(value) = look() {
      return value;
    }
    assert!(began.elapsed() < PATIENCE, "waited in vain for {what}");
    std::thread::sleep(Duration::from_millis(15));
  }
}

pub fn holds(what: &str, mut look: impl FnMut() -> bool) {
  until(what, || look().then_some(()));
}

/// One thing on screen: see `Node` in src/kit.rs.
#[derive(Clone, Debug)]
pub struct Node {
  pub name: String,
  pub text: String,
  pub x: f64,
  pub y: f64,
  pub w: f64,
  pub h: f64,
  pub on: bool,
  pub off: bool,
  pub cut: bool,
}

impl Node {
  pub fn right(&self) -> f64 {
    self.x + self.w
  }

  pub fn bottom(&self) -> f64 {
    self.y + self.h
  }

  pub fn center(&self) -> (f64, f64) {
    (self.x + self.w / 2.0, self.y + self.h / 2.0)
  }
}

pub struct Start<'a> {
  /// A folder used before, for a restart.
  pub config: Option<TempDir>,
  pub settings: Value,
  pub windows: Value,
  pub index: &'a [&'a Path],
  pub shown: bool,
}

impl Default for Start<'_> {
  fn default() -> Self {
    Start { config: None, settings: Value::Null, windows: Value::Null, index: &[], shown: false }
  }
}

pub struct App {
  child: Child,
  line: BufReader<TcpStream>,
  pub config: Option<TempDir>,
}

impl App {
  pub fn launch(exe: &Path, start: Start) -> App {
    let config = start.config.unwrap_or_else(|| tempfile::tempdir().expect("a folder for settings"));
    let write = |name: &str, value: Value| std::fs::write(config.path().join(name), value.to_string()).expect("settings are written");
    if !start.settings.is_null() || !config.path().join("settings.json").exists() {
      let mut settings = json!({ "language": "en", "transparency": 0 });
      for (key, value) in start.settings.as_object().into_iter().flatten() {
        settings[key] = value.clone();
      }
      write("settings.json", settings);
    }
    if !start.windows.is_null() {
      write("windows.json", start.windows);
    }
    let port = TcpListener::bind("127.0.0.1:0").and_then(|door| door.local_addr()).expect("a free port").port();
    let mut command = Command::new(exe);
    command
      .env("MYFILEEXPLORER_CONFIG_DIR", config.path())
      .env("MYFILEEXPLORER_DEBUG_PORT", port.to_string())
      .env("MYFILEEXPLORER_INDEX_ROOTS", std::env::join_paths(start.index).expect("plain paths"))
      .current_dir(config.path())
      .stdin(Stdio::null())
      .stdout(Stdio::null())
      .stderr(Stdio::piped());
    if !start.shown {
      command.env("MYFILEEXPLORER_UNSEEN", "1");
    }
    let mut child = command.spawn().expect("the program starts");
    let line = until("the program to listen", || {
      assert!(child.try_wait().expect("its state").is_none(), "the program ended at once");
      TcpStream::connect(("127.0.0.1", port)).ok()
    });
    line.set_read_timeout(Some(PATIENCE)).expect("a time limit");
    let mut app = App { child, line: BufReader::new(line), config: Some(config) };
    holds("the first window", || app.windows().iter().any(|one| one["kind"] == "explorer"));
    app
  }

  pub fn id(&self) -> u32 {
    self.child.id()
  }

  pub fn dir(&self) -> PathBuf {
    self.config.as_ref().expect("still there").path().to_path_buf()
  }

  /// Answers after everything the request set off has been drawn.
  pub fn ask(&mut self, request: Value) -> Value {
    writeln!(self.line.get_mut(), "{request}").expect("the program listens");
    let mut answer = String::new();
    self.line.read_line(&mut answer).expect("the program answers");
    assert!(!answer.is_empty(), "the program ended while it was asked {request}");
    serde_json::from_str(&answer).expect("an answer")
  }

  pub fn windows(&mut self) -> Vec<Value> {
    self.ask(json!({ "do": "windows" })).as_array().cloned().unwrap_or_default()
  }

  pub fn window(&mut self, name: &str) -> Option<Value> {
    self.windows().into_iter().find(|one| one["name"] == name)
  }

  pub fn explorers(&mut self) -> Vec<String> {
    self.windows().iter().filter(|one| one["kind"] == "explorer").filter_map(|one| one["name"].as_str().map(String::from)).collect()
  }

  pub fn nodes(&mut self, window: &str) -> Vec<Node> {
    let list = self.ask(json!({ "do": "map", "window": window }));
    let read = |one: &Value| {
      let number = |key: &str| one[key].as_f64().unwrap_or(0.0);
      let flag = |key: &str| one[key].as_bool().unwrap_or(false);
      let text = |key: &str| one[key].as_str().unwrap_or_default().to_string();
      Node { name: text("name"), text: text("text"), x: number("x"), y: number("y"), w: number("w"), h: number("h"), on: flag("on"), off: flag("off"), cut: flag("cut") }
    };
    list.as_array().into_iter().flatten().map(read).collect()
  }

  pub fn look(&mut self, window: &str, name: &str) -> Option<Node> {
    self.nodes(window).into_iter().find(|node| node.name == name)
  }

  /// Waits for it to be there.
  pub fn node(&mut self, window: &str, name: &str) -> Node {
    until(&format!("{name} in {window}"), || self.look(window, name))
  }

  pub fn input(&mut self, window: &str, events: Value) {
    self.ask(json!({ "do": "input", "window": window, "events": events }));
  }

  /// Presses and lets go, one drawing between each step as with a real mouse.
  pub fn press(&mut self, window: &str, at: (f64, f64), button: &str, mods: &[&str], times: usize) {
    let (x, y) = at;
    self.input(window, json!([{ "type": "mods", "mods": mods }, { "type": "move", "x": x, "y": y }]));
    for _ in 0..times {
      self.input(window, json!([{ "type": "down", "x": x, "y": y, "button": button, "mods": mods }]));
      self.input(window, json!([{ "type": "up", "x": x, "y": y, "button": button, "mods": mods }]));
    }
    self.input(window, json!([{ "type": "mods", "mods": [] }]));
  }

  pub fn click(&mut self, window: &str, name: &str) {
    self.click_with(window, name, "left", &[], 1);
  }

  pub fn click_with(&mut self, window: &str, name: &str, button: &str, mods: &[&str], times: usize) {
    let at = self.node(window, name).center();
    self.press(window, at, button, mods, times);
  }

  /// Carries one thing over another. What `over` sees is asked before it is let go.
  pub fn drag(&mut self, window: &str, from: &str, to: &str, mods: &[&str], over: impl FnOnce(&mut App)) {
    let ((x, y), (tx, ty)) = (self.node(window, from).center(), self.node(window, to).center());
    self.input(window, json!([{ "type": "move", "x": x, "y": y }]));
    self.input(window, json!([{ "type": "down", "x": x, "y": y }]));
    self.input(window, json!([{ "type": "move", "x": x + 9.0, "y": y }]));
    self.input(window, json!([{ "type": "mods", "mods": mods }, { "type": "move", "x": tx, "y": ty }]));
    over(self);
    self.input(window, json!([{ "type": "up", "x": tx, "y": ty, "mods": mods }]));
    self.input(window, json!([{ "type": "mods", "mods": [] }]));
  }

  pub fn key(&mut self, window: &str, key: &str, mods: &[&str]) {
    self.input(window, json!([{ "type": "mods", "mods": mods }, { "type": "key", "key": key, "mods": mods }, { "type": "key", "key": key, "mods": mods, "up": true }, { "type": "mods", "mods": [] }]));
  }

  pub fn text(&mut self, window: &str, text: &str) {
    self.input(window, json!([{ "type": "text", "text": text }]));
  }

  pub fn run(&mut self, window: &str, command: &str) {
    self.ask(json!({ "do": "run", "window": window, "command": command }));
  }

  pub fn settings(&mut self, patch: Value) -> Value {
    self.ask(json!({ "do": "settings", "patch": patch }))
  }

  pub fn state(&mut self) -> Value {
    self.ask(json!({ "do": "state" }))
  }

  pub fn picture(&mut self, window: &str) -> image::RgbaImage {
    let file = self.dir().join("shot.png");
    assert_eq!(self.ask(json!({ "do": "shot", "window": window, "file": file })), true, "a picture of {window}");
    let picture = image::open(&file).expect("the picture").into_rgba8();
    let _ = std::fs::remove_file(file);
    picture
  }

  pub fn ended(&mut self) -> bool {
    self.child.try_wait().is_ok_and(|state| state.is_some())
  }

  /// Ends it as the tray menu does. Returns its settings folder and what it complained about.
  pub fn quit(mut self) -> (TempDir, String) {
    let _ = writeln!(self.line.get_mut(), "{}", json!({ "do": "quit" }));
    holds("the program to end by itself", || self.ended());
    let mut log = String::new();
    if let Some(mut out) = self.child.stderr.take() {
      let _ = out.read_to_string(&mut log);
    }
    (self.config.take().expect("still there"), log)
  }
}

impl Drop for App {
  fn drop(&mut self) {
    if !self.ended() {
      let _ = self.child.kill();
      let _ = self.child.wait();
    }
  }
}
