//! The real program, driven as a person would. Five suites, each with a program, a settings
//! folder and files of its own, so that they can run at the same time.

use crate::drive::{holds, until, App, Node, Start};
use crate::test::Tests;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tempfile::TempDir;

type Suite = fn(&mut Tests, &Path);

pub const SUITES: [(&str, &str, Suite); 5] = [
  ("files", "moving about, and everything that changes files", files),
  ("search", "the index, searching, and very large folders", search),
  ("look", "bars, menus and dialogs: all there, in line, nothing cut", look),
  ("views", "every way of showing files, and the size of icons", views),
  ("windows", "several windows, the tray, and coming back after a restart", windows),
];

const W: &str = "w1";
const START: [&str; 6] = ["alpha", "beta", "file 2.txt", "file 10.txt", "picture.png", "zebra.pdf"];

/// Files to play with.
struct Lab(TempDir);

impl Lab {
  fn new() -> Lab {
    let lab = Lab(tempfile::tempdir().expect("a folder"));
    let icon = fs::read(crate::root().join("assets/icon.png")).expect("the icon");
    for (name, text) in [("alpha/inner/deep note.txt", "deep".as_bytes()), ("beta/readme.md", b"read me"), ("file 2.txt", b"two"), ("file 10.txt", b"ten"), ("picture.png", &icon), ("zebra.pdf", &[b'x'; 3000])] {
      let path = lab.0.path().join(name);
      fs::create_dir_all(path.parent().expect("inside the lab")).expect("a folder");
      fs::write(path, text).expect("a file");
    }
    lab
  }

  fn path(&self) -> &Path {
    self.0.path()
  }

  fn at(&self, name: &str) -> PathBuf {
    self.path().join(name)
  }

  fn text(&self, name: &str) -> String {
    let path = if name.is_empty() { self.path().to_path_buf() } else { name.split('/').fold(self.path().to_path_buf(), |path, part| path.join(part)) };
    path.to_string_lossy().into_owned()
  }

  fn has(&self, name: &str) -> bool {
    self.at(name).exists()
  }

  fn open(&self, exe: &Path) -> App {
    App::launch(exe, Start { windows: json!({ "windows": [{ "tabs": [self.text("")], "width": 900, "height": 560 }] }), index: &[self.path()], ..Start::default() })
  }
}

fn texts(value: &Value) -> Vec<String> {
  value.as_array().into_iter().flatten().filter_map(|one| one.as_str().map(String::from)).collect()
}

fn state_of(app: &mut App, window: &str) -> Value {
  app.window(window).unwrap_or_default()
}

fn names(app: &mut App) -> Vec<String> {
  texts(&state_of(app, W)["entries"])
}

fn chosen(app: &mut App) -> Vec<String> {
  texts(&state_of(app, W)["selected"])
}

fn here(app: &mut App, window: &str) -> String {
  state_of(app, window)["here"].as_str().unwrap_or_default().to_string()
}

fn shows(app: &mut App, list: &[&str]) {
  let mut last = Vec::new();
  let began = Instant::now();
  while began.elapsed() < Duration::from_secs(8) {
    last = names(app);
    if last == list {
      return;
    }
    std::thread::sleep(Duration::from_millis(15));
  }
  panic!("the list should be {list:?} but is {last:?}");
}

fn lists(app: &mut App, name: &str, there: bool) {
  holds(&format!("{name} to {}", if there { "appear" } else { "go" }), || names(app).iter().any(|own| own == name) == there);
}

fn dialog(app: &mut App, name: &str) {
  holds(&format!("the {name} window"), || app.window(name).is_some());
}

fn gone(app: &mut App, name: &str) {
  holds(&format!("the {name} window to close"), || app.window(name).is_none());
}

fn address(app: &mut App, path: &str) {
  app.key(W, "L", &["ctrl"]);
  app.node(W, "address");
  app.text(W, path);
  app.key(W, "Enter", &[]);
}

/// Buttons of the tool bar that cannot be pressed.
fn off(app: &mut App) -> Vec<String> {
  let list = app.nodes(W);
  list.iter().filter(|node| node.off).filter_map(|node| node.name.strip_prefix("cmd:")).filter(|id| *id != "paste").map(String::from).collect()
}

// ---------------------------------------------------------------------------------------

fn files(t: &mut Tests, exe: &Path) {
  let lab = Lab::new();
  let mut app = lab.open(exe);
  let app = &mut app;

  t.run("a window opens on its folder: folders first, numbers in order", || shows(app, &START));
  t.run("a double click opens a folder; back, forward and up return", || {
    app.click_with(W, "row:alpha", "left", &[], 2);
    shows(app, &["inner"]);
    assert_eq!(app.node(W, "crumb:last").text, "alpha");
    app.key(W, "ArrowLeft", &["alt"]);
    shows(app, &START);
    assert_eq!(chosen(app), ["alpha"], "the folder one came from is selected");
    app.key(W, "ArrowRight", &["alt"]);
    shows(app, &["inner"]);
    app.key(W, "Backspace", &[]);
    shows(app, &START);
    let at = app.node(W, "files").center();
    app.press(W, at, "back", &[], 1);
    shows(app, &["inner"]);
    app.press(W, at, "back", &[], 1);
    shows(app, &START);
  });
  t.run("keyboard: arrows, shift, select all, type ahead, escape", || {
    app.key(W, "Home", &[]);
    app.key(W, "ArrowDown", &["shift"]);
    assert_eq!(chosen(app), ["alpha", "beta"]);
    app.key(W, "A", &["ctrl"]);
    assert_eq!(chosen(app).len(), 6);
    app.key(W, "Escape", &[]);
    assert!(chosen(app).is_empty());
    app.text(W, "z");
    assert_eq!(chosen(app), ["zebra.pdf"]);
  });
  t.run("clicks with Ctrl and Shift, and a frame drawn over empty space, select", || {
    app.click(W, "row:alpha");
    app.click_with(W, "row:file 2.txt", "left", &["ctrl"], 1);
    assert_eq!(chosen(app), ["alpha", "file 2.txt"]);
    app.click_with(W, "row:picture.png", "left", &["shift"], 1);
    assert_eq!(chosen(app), ["file 2.txt", "file 10.txt", "picture.png"]);
    let (last, first) = (app.node(W, "row:zebra.pdf"), app.node(W, "row:picture.png"));
    let (x, y) = (last.x + 200.0, last.bottom() + 40.0);
    app.input(W, json!([{ "type": "move", "x": x, "y": y }]));
    app.input(W, json!([{ "type": "down", "x": x, "y": y }]));
    app.input(W, json!([{ "type": "move", "x": x - 60.0, "y": first.center().1 }]));
    app.input(W, json!([{ "type": "up", "x": x - 60.0, "y": first.center().1 }]));
    assert_eq!(chosen(app), ["picture.png", "zebra.pdf"]);
    app.key(W, "Escape", &[]);
  });
  t.run("a typed address goes there; a wrong one says so and stays", || {
    address(app, &lab.text("beta"));
    shows(app, &["readme.md"]);
    address(app, &lab.text("nowhere"));
    assert!(app.node(W, "toast").text.contains("Not found"));
    shows(app, &["readme.md"]);
    app.key(W, "Backspace", &[]);
    shows(app, &START);
  });
  t.run("a new folder is named in place", || {
    app.key(W, "N", &["ctrl", "shift"]);
    app.node(W, "rename");
    app.text(W, "made here");
    app.key(W, "Enter", &[]);
    holds("the folder on disk", || lab.has("made here"));
    lists(app, "made here", true);
  });
  t.run("Escape leaves a name as it was", || {
    app.click(W, "row:zebra.pdf");
    app.key(W, "F2", &[]);
    app.node(W, "rename");
    app.text(W, "never");
    app.key(W, "Escape", &[]);
    assert!(app.look(W, "rename").is_none());
    std::thread::sleep(Duration::from_millis(150));
    assert!(lab.has("zebra.pdf") && !lab.has("never.pdf"));
  });
  t.run("F2 renames all but the extension; undo takes it back", || {
    app.click(W, "row:zebra.pdf");
    app.key(W, "F2", &[]);
    app.node(W, "rename");
    app.text(W, "horse");
    app.key(W, "Enter", &[]);
    holds("the new name on disk", || lab.has("horse.pdf"));
    holds("undo to be offered", || app.state()["canUndo"] == true);
    app.key(W, "Z", &["ctrl"]);
    holds("the old name on disk", || lab.has("zebra.pdf") && !lab.has("horse.pdf"));
  });
  t.run("a name that is taken or not allowed is refused in words", || {
    lists(app, "zebra.pdf", true);
    app.click(W, "row:zebra.pdf");
    app.key(W, "F2", &[]);
    app.node(W, "rename");
    app.text(W, if cfg!(windows) { "a?b" } else { "a/b" });
    app.key(W, "Enter", &[]);
    assert!(app.node(W, "toast").on, "shown as an error");
    holds("the file to keep its name", || lab.has("zebra.pdf"));
  });
  t.run("the tool bar: buttons follow the selection; redo and undo work", || {
    holds("redo to be offered", || !off(app).contains(&"redo".into()));
    app.click(W, "cmd:redo");
    holds("the new name again", || lab.has("horse.pdf") && !lab.has("zebra.pdf"));
    holds("redo to be used up", || off(app).contains(&"redo".into()));
    app.click(W, "cmd:undo");
    holds("the old name again", || lab.has("zebra.pdf") && !lab.has("horse.pdf"));
    lists(app, "zebra.pdf", true);
    app.key(W, "Escape", &[]);
    assert_eq!(off(app), ["cut", "copy", "rename", "remove"]);
    app.click(W, "row:zebra.pdf");
    assert!(off(app).is_empty());
    app.click(W, "cmd:selectAll");
    assert_eq!(off(app), ["rename"]);
    app.key(W, "Escape", &[]);
    for on in [true, false] {
      app.click(W, "cmd:favorite");
      holds("the favorite to follow", || app.node(W, "cmd:favorite").on == on);
      assert_eq!(app.settings(Value::Null)["favorites"].as_array().map(Vec::len), Some(on as usize));
    }
  });
  t.run("copy and paste; the same name asks and keeps both", || {
    for time in 0..2 {
      app.click(W, "row:zebra.pdf");
      app.key(W, "C", &["ctrl"]);
      holds("the clipboard to hold it", || app.state()["canPaste"] == true);
      app.click(W, "row:beta");
      app.key(W, "V", &["ctrl"]);
      if time == 0 {
        holds("the copy", || lab.has("beta/zebra.pdf"));
      }
    }
    dialog(app, "conflict");
    app.click("conflict", "choice:keepBoth");
    let copies = || fs::read_dir(lab.at("beta")).expect("beta").flatten().filter(|item| item.file_name().to_string_lossy().starts_with("zebra")).count();
    holds("a second copy", || copies() == 2);
    gone(app, "conflict");
    assert!(lab.has("zebra.pdf"));
  });
  t.run("cut and paste moves, and what is cut looks faint", || {
    app.click(W, "row:file 10.txt");
    app.key(W, "X", &["ctrl"]);
    holds("the cut file to turn faint", || app.node(W, "row:file 10.txt").off);
    app.click(W, "row:beta");
    app.key(W, "V", &["ctrl"]);
    holds("the move", || lab.has("beta/file 10.txt") && !lab.has("file 10.txt"));
    lists(app, "file 10.txt", false);
    holds("the clipboard to be empty", || app.state()["canPaste"] == false);
  });
  t.run("dragging onto a folder moves; with Ctrl it copies", || {
    app.drag(W, "row:file 2.txt", "row:made here", &[], |app| assert!(app.node(W, "target").text.ends_with("made here")));
    holds("the move", || lab.has("made here/file 2.txt") && !lab.has("file 2.txt"));
    lists(app, "file 2.txt", false);
    app.drag(W, "row:picture.png", "row:made here", &["ctrl"], |_| {});
    holds("the copy", || lab.has("made here/picture.png") && lab.has("picture.png"));
  });
  t.run("files dropped from another program ask: copy or move", || {
    let from = Lab::new();
    let to = app.node(W, "row:beta").center();
    app.ask(json!({ "do": "drop", "window": W, "x": to.0, "y": to.1, "paths": [from.text("file 2.txt")] }));
    holds("the menu", || app.window("menu").is_some());
    app.click("menu", "menu:copyHere");
    holds("the copy", || lab.has("beta/file 2.txt"));
    assert!(from.has("file 2.txt"));
  });
  t.run("delete asks, uses the trash, and undo brings it back", || {
    app.click(W, "row:picture.png");
    app.key(W, "Delete", &[]);
    dialog(app, "confirm");
    assert!(app.node("confirm", "words").text.contains("picture.png to the trash"));
    app.click("confirm", "push:ok");
    holds("the file to go", || !lab.has("picture.png"));
    gone(app, "confirm");
    if cfg!(target_os = "macos") {
      return; // The trash cannot be read back there.
    }
    for (key, there) in [("Z", true), ("Y", false), ("Z", true)] {
      let word = if key == "Z" { "canUndo" } else { "canRedo" };
      holds("the step to be offered", || app.state()[word] == true && app.state()["jobs"] == 0);
      app.key(W, key, &["ctrl"]);
      holds("the file to follow", || lab.has("picture.png") == there);
    }
    lists(app, "picture.png", true);
  });
  t.run("deleting for good asks in other words, and Escape leaves everything", || {
    app.click(W, "row:picture.png");
    app.key(W, "Delete", &["shift"]);
    dialog(app, "confirm");
    assert!(app.node("confirm", "words").text.contains("cannot be undone"), "{}", app.node("confirm", "words").text);
    app.key("confirm", "Escape", &[]);
    gone(app, "confirm");
    assert!(lab.has("picture.png"));
  });
  t.run("properties say what it is, and add folders up", || {
    app.click(W, "row:made here");
    app.key(W, "Enter", &["alt"]);
    dialog(app, "properties");
    let icon = fs::metadata(crate::root().join("assets/icon.png")).expect("the icon").len();
    let words = until("the sum", || app.look("properties", "fact:contents"));
    assert!(words.text.starts_with('2'), "{words:?}");
    assert!(app.node("properties", "fact:size").text.replace(',', "").contains(&(icon + 3).to_string()));
    app.key("properties", "Escape", &[]);
    gone(app, "properties");
  });
  t.run("what other programs do in the folder shows up", || {
    fs::write(lab.at("from outside.txt"), "hi").expect("a file");
    lists(app, "from outside.txt", true);
    fs::remove_file(lab.at("from outside.txt")).expect("gone");
    lists(app, "from outside.txt", false);
  });
}

// ---------------------------------------------------------------------------------------

fn ready(app: &mut App) -> Value {
  until("the index", || app.state()["index"].as_array().and_then(|disks| disks.iter().find(|disk| disk["state"] == "ready").cloned()))
}

fn find(app: &mut App, words: &str) {
  app.key(W, "F", &["ctrl"]);
  app.node(W, "search");
  app.text(W, words);
}

fn search(t: &mut Tests, exe: &Path) {
  let (lab, many) = (Lab::new(), tempfile::tempdir().expect("a folder"));
  std::thread::scope(|scope| {
    let many = many.path();
    (0..8).for_each(|part| drop(scope.spawn(move || (part..20_000).step_by(8).for_each(|i| fs::write(many.join(format!("n{i}.txt")), "").expect("a file")))));
  });
  let mut app = lab.open(exe);
  let app = &mut app;

  t.run("the index is ready and counts the names", || {
    let disk = ready(app);
    assert_eq!(disk["root"], lab.text(""));
    assert!(disk["count"].as_u64() >= Some(9), "{disk}");
  });
  t.run("search finds at any depth and follows the disk while it is open", || {
    shows(app, &START);
    find(app, "deep");
    shows(app, &["deep note.txt"]);
    fs::write(lab.at("beta/deep blue.txt"), "").expect("a file");
    holds("a file created meanwhile", || names(app).len() == 2);
    fs::remove_file(lab.at("alpha/inner/deep note.txt")).expect("gone");
    shows(app, &["deep blue.txt"]);
    assert_eq!(app.node(W, "status").text, "1 found");
    assert!(app.look(W, "head:folder").is_some(), "found files show where they are");
    app.key(W, "Escape", &[]);
    shows(app, &START);
  });
  t.run("search over all disks starts from any folder", || {
    app.click_with(W, "row:alpha", "left", &[], 2);
    shows(app, &["inner"]);
    app.click(W, "scope");
    find(app, "*.md");
    shows(app, &["readme.md"]);
    app.click(W, "scope");
    holds("the folder alone to have none", || names(app).is_empty() && !app.node(W, "note").text.is_empty());
    app.click(W, "clear");
    shows(app, &["inner"]);
    app.key(W, "ArrowLeft", &["alt"]);
    shows(app, &START);
  });
  t.run("turning the index off deletes it, and search still works", || {
    let index = app.dir().join("index");
    let saved = || fs::read_dir(&index).into_iter().flatten().flatten().filter(|item| item.path().extension().is_some_and(|ext| ext == "idx")).count();
    holds("the saved index", || saved() == 1);
    app.settings(json!({ "index": false }));
    holds("the saved index to go", || saved() == 0);
    find(app, "readme");
    shows(app, &["readme.md"]);
    app.key(W, "Escape", &[]);
    app.settings(json!({ "index": true }));
    ready(app);
  });
  t.run("rebuilding from the settings reads everything again", || {
    app.run(W, "settings");
    dialog(app, "settings");
    app.click("settings", "page:searchTab");
    app.click("settings", "push:rebuild");
    holds("the index to begin anew", || app.state()["index"].as_array().is_none_or(|disks| disks.iter().all(|disk| disk["state"] != "ready")));
    ready(app);
    app.click("settings", "push:cancel");
    gone(app, "settings");
  });
  t.run("a folder of 20,000 files opens quickly and draws only what is seen", || {
    let began = Instant::now();
    address(app, &many.path().to_string_lossy());
    holds("all of them", || app.node(W, "status").text.starts_with("20,000 items"));
    let took = began.elapsed();
    assert!(took < Duration::from_secs(4), "{took:?}");
    let rows = |app: &mut App| app.nodes(W).into_iter().filter_map(|node| node.name.strip_prefix("row:").map(String::from)).collect::<Vec<_>>();
    assert!(rows(app).len() < 60);
    app.key(W, "End", &[]);
    assert_eq!(rows(app).last().map(String::as_str), Some("n19999.txt"));
  });
  t.run("typing in a search box of 20,000 files stays quick", || {
    find(app, "n1999");
    let began = Instant::now();
    holds("the hits", || names(app).len() == 11);
    assert!(began.elapsed() < Duration::from_secs(3), "{:?}", began.elapsed());
    app.key(W, "Escape", &[]);
    app.key(W, "ArrowLeft", &["alt"]);
    shows(app, &START);
  });
}

// ---------------------------------------------------------------------------------------

/// What does not fit, what stands outside of its window, and which things on one bar do not
/// stand in line.
fn faults(nodes: &[Node], width: f64, height: f64, line: &[&str]) -> Vec<String> {
  let mut out = Vec::new();
  for node in nodes {
    if node.cut {
      out.push(format!("{} is cut: {}", node.name, node.text));
    }
    if node.x < -0.5 || node.right() > width + 0.5 || node.bottom() > height + 0.5 {
      out.push(format!("{} reaches out of the window: {} to {}, down to {}", node.name, node.x, node.right(), node.bottom()));
    }
  }
  for start in line {
    let places: HashSet<String> = nodes.iter().filter(|node| node.name.starts_with(start)).map(|node| format!("{}+{}", node.y, node.h)).collect();
    if places.len() > 1 {
      out.push(format!("{start} is not in line: {places:?}"));
    }
  }
  out
}

fn look(t: &mut Tests, exe: &Path) {
  let lab = Lab::new();
  let mut app = lab.open(exe);
  let app = &mut app;
  shows(app, &START);

  t.run("the bars fit the smallest window: every button whole and side by side", || {
    let source = fs::read_to_string(crate::root().join("src/settings.rs")).expect("the source");
    let least = source.split_once("MIN_SIZE: (f64, f64) = (").and_then(|(_, rest)| rest.split_once(')')).expect("the smallest size").0;
    let sides: Vec<f64> = least.split(", ").map(|side| side.parse().expect("a number")).collect();
    app.ask(json!({ "do": "size", "window": W, "width": sides[0], "height": sides[1] }));
    holds("the window to shrink", || state_of(app, W)["width"].as_f64().zip(state_of(app, W)["scale"].as_f64()).is_some_and(|(width, scale)| (width / scale - sides[0]).abs() < 1.0));
    app.input(W, json!([{ "type": "move", "x": 5, "y": 5 }]));
    // With icons shown, the foot has the most to hold.
    app.run(W, "viewLarge");
    let nodes = app.nodes(W);
    let bars: Vec<Node> = nodes.into_iter().filter(|node| ["title", "tool:", "zoom:", "cmd:", "tab:", "scope", "search", "status", "free", "grip"].iter().any(|start| node.name.starts_with(start))).collect();
    let mut bad = faults(&bars, sides[0], sides[1], &["cmd:"]);
    for (i, a) in bars.iter().enumerate() {
      for b in &bars[i + 1..] {
        if a.x + 0.5 < b.right() && b.x + 0.5 < a.right() && a.y + 0.5 < b.bottom() && b.y + 0.5 < a.bottom() {
          bad.push(format!("{} lies on {}", a.name, b.name));
        }
      }
    }
    assert_eq!(bars.iter().filter(|node| node.name.starts_with("cmd:")).count(), 22, "no command is left out");
    assert_eq!(bars.iter().filter(|node| node.name.starts_with("zoom:")).count(), 3);
    app.run(W, "viewDetails");
    app.ask(json!({ "do": "size", "window": W, "width": 900, "height": 560 }));
    assert!(bad.is_empty(), "{}", bad.join("\n"));
  });
  t.run("bar buttons stand in line: equal height, equal centre", || {
    let nodes = app.nodes(W);
    for bar in [&["tool:newTab", "tool:menu", "tool:minimize", "tool:maximize", "tool:close"][..], &["tool:sidebar", "tool:back", "tool:forward", "tool:up", "tool:refresh"], &["cmd:"]] {
      let places: HashSet<String> = nodes.iter().filter(|node| bar.iter().any(|name| node.name.starts_with(name))).map(|node| format!("{}+{}", node.y, node.h)).collect();
      assert_eq!(places.len(), 1, "{bar:?}: {places:?}");
    }
  });
  t.run("the title bar names the program and its version, left of the tabs", || {
    let (title, tab) = (app.node(W, "title"), app.node(W, "tab:0"));
    assert_eq!(title.text, format!("MyFileExplorer V{}", crate::version().expect("a version")));
    assert!(!title.cut && title.right() < tab.x, "{title:?} {tab:?}");
  });
  t.run("settings and about stand right of the view button, and open", || {
    let [view, settings, about] = ["cmd:view", "cmd:settings", "cmd:about"].map(|name| app.node(W, name));
    assert!(view.right() < settings.x && settings.right() < about.x, "{view:?} {settings:?} {about:?}");
    for name in ["settings", "about"] {
      app.click(W, &format!("cmd:{name}"));
      dialog(app, name);
      app.key(name, "Escape", &[]);
      gone(app, name);
    }
  });
  t.run("the resize mark is whole: clear of the rounded corner and of the text", || {
    let (grip, free) = (app.node(W, "grip"), app.node(W, "free"));
    let (width, height, radius) = (900.0, 560.0, 18.0);
    let (x, y) = (grip.right() - (width - radius), grip.bottom() - (height - radius));
    assert!(x.max(0.0).hypot(y.max(0.0)) < radius - 1.0, "the corner cuts it: {grip:?}");
    assert!(free.right() < grip.x && free.text.ends_with("free"), "{free:?}");
  });
  t.run("drives show how full they are, and free / total space, uncut", || {
    let nodes = until("the drives", || Some(app.nodes(W)).filter(|nodes| nodes.iter().any(|node| node.name.starts_with("space:"))));
    let of = |start: &str| nodes.iter().filter(|node| node.name.starts_with(start)).collect::<Vec<_>>();
    let (percents, spaces) = (of("percent:"), of("space:"));
    assert_eq!(percents.len(), spaces.len());
    for (percent, space) in percents.iter().zip(&spaces) {
      let part: f64 = percent.text.trim_end_matches('%').parse().expect("a percentage");
      assert!((0.0..=100.0).contains(&part) && !percent.cut && !space.cut, "{percent:?} {space:?}");
      let (free, total) = space.text.split_once(" / ").expect("free / total");
      assert!(free.ends_with('B') && total.ends_with('B'));
    }
    let edges: HashSet<i64> = percents.iter().map(|node| node.right() as i64).collect();
    assert_eq!(edges.len(), 1, "percentages line up");
  });
  t.run("icon view shows a picture as it is, in several columns", || {
    app.click(W, "cmd:viewLarge");
    let node = app.node(W, "row:picture.png");
    let colors = |app: &mut App| {
      let picture = app.picture(W);
      let scale = state_of(app, W)["scale"].as_f64().unwrap_or(1.0);
      let area = |at: f64| (at * scale) as u32;
      let mut seen = HashSet::new();
      for y in area(node.y + 8.0)..area(node.y + 104.0) {
        (area(node.x + 20.0)..area(node.right() - 20.0)).for_each(|x| {
          seen.insert(picture.get_pixel(x, y).0);
        });
      }
      seen.len()
    };
    holds("the picture", || colors(app) > 600);
    let columns: HashSet<i64> = app.nodes(W).iter().filter(|node| node.name.starts_with("row:")).map(|node| node.x as i64).collect();
    assert!(columns.len() > 1);
    app.click(W, "cmd:viewDetails");
  });
  t.run("a right click opens the menu for that item, everything inside it", || {
    app.click_with(W, "row:alpha", "right", &[], 1);
    holds("the menu", || app.window("menu").is_some());
    let menu = app.window("menu").expect("the menu");
    let (width, height, scale) = (menu["width"].as_f64().expect("a width"), menu["height"].as_f64().expect("a height"), menu["scale"].as_f64().expect("a scale"));
    let nodes = app.nodes("menu");
    let has = |id: &str| nodes.iter().any(|node| node.name == format!("menu:{id}"));
    assert!(has("openTab") && has("cut") && has("properties") && !has("openWith"));
    assert_eq!(faults(&nodes, width / scale, height / scale, &[]), Vec::<String>::new());
    app.click("menu", "menu:openTab");
    holds("the new tab", || texts(&state_of(app, W)["tabs"]).len() == 2);
    shows(app, &["inner"]);
    app.key(W, "W", &["ctrl"]);
    holds("one tab", || texts(&state_of(app, W)["tabs"]).len() == 1);
    shows(app, &START);
  });
  t.run("menus stay on their screen, and arrows and Enter work in them", || {
    let areas = app.state()["areas"].clone();
    let area: Vec<f64> = areas[0].as_array().expect("a screen").iter().filter_map(Value::as_f64).collect();
    app.ask(json!({ "do": "place", "window": W, "x": area[0] + area[2] - 500.0, "y": area[1] + area[3] - 260.0 }));
    app.click_with(W, "row:zebra.pdf", "right", &[], 1);
    holds("the menu", || app.window("menu").is_some());
    let menu = app.window("menu").expect("the menu");
    let number = |key: &str| menu[key].as_f64().expect("a number");
    assert!(number("x") + number("width") <= area[0] + area[2] + 1.0 && number("y") + number("height") <= area[1] + area[3] + 1.0, "{menu}");
    app.key("menu", "ArrowUp", &[]);
    app.key("menu", "Enter", &[]);
    dialog(app, "properties");
    app.key("properties", "Escape", &[]);
    gone(app, "properties");
    app.ask(json!({ "do": "place", "window": W, "x": area[0] + 60.0, "y": area[1] + 60.0 }));
  });
  t.run("the tray menu offers show, hide, new window, settings, about, exit", || {
    app.ask(json!({ "do": "tray" }));
    holds("the menu", || app.window("menu").is_some());
    let ids: Vec<String> = app.nodes("menu").into_iter().map(|node| node.name).collect();
    assert_eq!(ids, ["showWindows", "hideWindows", "newWindow", "settings", "about", "exit"].map(|id| format!("menu:{id}")));
    app.key("menu", "Escape", &[]);
    gone(app, "menu");
  });
  t.run("many tabs: arrows appear and nothing is pushed out", || {
    assert!(app.look(W, "tool:tabsLeft").is_none());
    (0..9).for_each(|_| app.key(W, "T", &["ctrl"]));
    assert_eq!(texts(&state_of(app, W)["tabs"]).len(), 10);
    let (arrow, close, menu) = (app.node(W, "tool:tabsLeft"), app.node(W, "tool:close"), app.node(W, "tool:menu"));
    assert!(arrow.right() < menu.x && close.right() < 900.0);
    app.click(W, "tab-close:8");
    assert_eq!(texts(&state_of(app, W)["tabs"]).len(), 9);
    (0..8).for_each(|_| app.key(W, "W", &["ctrl"]));
    shows(app, &START);
  });
  t.run("settings: a theme is shown at once and taken back on Cancel", || {
    let ground = |app: &mut App| app.picture(W).get_pixel(450, 500).0;
    let before = ground(app);
    app.run(W, "settings");
    dialog(app, "settings");
    app.click("settings", "page:look");
    app.click("settings", "theme:light-sand");
    assert!(ground(app)[0].abs_diff(0xf6) < 4, "the colour of sand");
    app.click("settings", "push:cancel");
    gone(app, "settings");
    assert_eq!(ground(app), before);
    let kept = fs::read_to_string(app.dir().join("settings.json")).expect("the settings");
    assert!(!kept.contains("light-sand"));
  });
  t.run("settings: every page fits its window and lines up, in both languages", || {
    app.run(W, "settings");
    dialog(app, "settings");
    for language in ["ko", "en"] {
      app.click("settings", "page:general");
      app.click("settings", &format!("set:language:{language}"));
      for page in ["general", "look", "files", "searchTab"] {
        app.click("settings", &format!("page:{page}"));
        let own = app.window("settings").expect("the settings");
        let side = |key: &str| own[key].as_f64().expect("a number") / own["scale"].as_f64().expect("a scale");
        let nodes = app.nodes("settings");
        let foot: HashSet<i64> = nodes.iter().filter(|node| ["push:ok", "push:cancel", "push:defaults"].contains(&node.name.as_str())).map(|node| (node.y * 10.0) as i64).collect();
        let mut bad = faults(&nodes, side("width"), side("height"), &["page:"]);
        if foot.len() != 1 {
          bad.push("the buttons are not in line".into());
        }
        let ok = nodes.iter().find(|node| node.name == "push:ok").expect("OK");
        if (side("height") - ok.bottom() - 10.0).abs() > 1.5 {
          bad.push(format!("the window is {} high, its last button ends at {}", side("height"), ok.bottom()));
        }
        let words: HashSet<i64> = nodes.iter().filter(|node| node.name.starts_with("word:")).map(|node| node.x as i64).collect();
        if words.len() > 1 {
          bad.push("the names do not start in one column".into());
        }
        assert!(bad.is_empty(), "{language} {page}:\n{}", bad.join("\n"));
      }
    }
    app.click("settings", "push:cancel");
    gone(app, "settings");
  });
  t.run("settings: OK keeps what was chosen", || {
    app.run(W, "settings");
    dialog(app, "settings");
    app.click("settings", "page:files");
    app.click("settings", "set:showExtensions");
    app.click("settings", "push:ok");
    gone(app, "settings");
    let kept = fs::read_to_string(app.dir().join("settings.json")).expect("the settings");
    assert_eq!(serde_json::from_str::<Value>(&kept).expect("json")["showExtensions"], false);
    app.settings(json!({ "showExtensions": true }));
  });
  t.run_if(cfg!(windows), "Checked on Windows only.", "start with the system: the entry is made and removed", || {
    let name = format!("MyFileExplorer-test-{}", app.id());
    let entry = || {
      let out = std::process::Command::new("reg").args(["query", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", &name]).output().expect("reg");
      String::from_utf8_lossy(&out.stdout).to_lowercase()
    };
    for on in [true, false] {
      app.run(W, "settings");
      dialog(app, "settings");
      app.click("settings", "set:startAtLogin");
      app.click("settings", "push:ok");
      gone(app, "settings");
      let now = entry();
      assert_eq!(now.contains("myfileexplorer.exe") && now.contains("--login"), on, "{now}");
    }
  });
  t.run("a background picture is read and shown", || {
    fs::copy(crate::root().join("assets/icon.png"), app.dir().join("wallpaper-1.png")).expect("a picture");
    let before = app.picture(W);
    app.settings(json!({ "wallpaper": "wallpaper-1.png", "wallpaperOpacity": 90 }));
    holds("the picture", || state_of(app, W)["wallpaper"] == true);
    let after = app.picture(W);
    let changed = before.pixels().zip(after.pixels()).filter(|(a, b)| a != b).count();
    assert!(changed > 20_000, "{changed} pixels changed");
    app.settings(json!({ "wallpaper": "" }));
  });
}

// ---------------------------------------------------------------------------------------

/// How many windows with the program's title the process shows.
#[cfg(windows)]
fn on_screen(process: u32) -> usize {
  use windows_sys::core::BOOL;
  use windows_sys::Win32::Foundation::{HWND, LPARAM};
  use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible};
  unsafe extern "system" fn each(window: HWND, state: LPARAM) -> BOOL {
    // SAFETY: `state` is the pair below, which outlives the call.
    let (process, count) = unsafe { &mut *(state as *mut (u32, usize)) };
    let (mut own, mut title) = (0, [0u16; 64]);
    // SAFETY: the buffers are as long as said.
    let length = unsafe {
      GetWindowThreadProcessId(window, &mut own);
      GetWindowTextW(window, title.as_mut_ptr(), title.len() as i32)
    };
    if own == *process && unsafe { IsWindowVisible(window) } != 0 && String::from_utf16_lossy(&title[..length as usize]).starts_with("MyFileExplorer") {
      *count += 1;
    }
    1
  }
  let mut state = (process, 0);
  // SAFETY: the callback only runs during the call.
  unsafe { EnumWindows(Some(each), &mut state as *mut _ as LPARAM) };
  state.1
}

/// The way files are shown now, and the size of icons.
fn way(app: &mut App) -> (String, u64) {
  let state = state_of(app, W);
  (state["view"].as_str().unwrap_or_default().to_string(), state["iconSize"].as_u64().unwrap_or(0))
}

fn rows(app: &mut App) -> Vec<Node> {
  app.nodes(W).into_iter().filter(|node| node.name.starts_with("row:")).collect()
}

fn views(t: &mut Tests, exe: &Path) {
  const WAYS: [(&str, &str); 8] = [("viewHuge", "icons"), ("viewLarge", "icons"), ("viewMedium", "icons"), ("viewSmall", "small"), ("viewList", "columns"), ("viewDetails", "details"), ("viewTiles", "tiles"), ("viewContent", "content")];
  let lab = Lab::new();
  let mut app = lab.open(exe);
  let app = &mut app;
  shows(app, &START);

  t.run("the view menu offers six ways and five switches, uncut; two more are buttons", || {
    app.click(W, "cmd:view");
    holds("the menu", || app.window("menu").is_some());
    let menu = app.window("menu").expect("the menu");
    let side = |key: &str| menu[key].as_f64().expect("a number") / menu["scale"].as_f64().expect("a scale");
    let nodes = app.nodes("menu");
    let ids: Vec<&str> = nodes.iter().map(|node| node.name.trim_start_matches("menu:")).collect();
    let switches = ["compact", "checkboxes", "sidebar", "showExtensions", "showHidden"];
    assert_eq!(ids, WAYS.iter().map(|(id, _)| *id).filter(|id| !["viewMedium", "viewSmall"].contains(id)).chain(switches).collect::<Vec<_>>());
    let on: Vec<&str> = nodes.iter().filter(|node| node.on).map(|node| node.name.trim_start_matches("menu:")).collect();
    assert_eq!(on, ["viewDetails", "sidebar", "showExtensions"]);
    assert_eq!(faults(&nodes, side("width"), side("height"), &[]), Vec::<String>::new());
    app.click("menu", "menu:viewTiles");
    assert_eq!(way(app).0, "tiles");
    for (id, now) in [("viewMedium", ("icons", 50)), ("viewSmall", ("small", 50))] {
      app.click(W, &format!("cmd:{id}"));
      assert_eq!(way(app), (now.0.to_string(), now.1));
      assert!(app.node(W, &format!("cmd:{id}")).on, "{id} is lit");
    }
  });
  for (i, (id, key)) in WAYS.into_iter().enumerate() {
    t.run(&format!("{id}: files side by side, found by pointer and arrows"), || {
      app.key(W, &(i + 1).to_string(), &["ctrl", "shift"]);
      assert_eq!(way(app).0, key);
      let (files, rows) = (app.node(W, "files"), rows(app));
      assert!(rows.len() >= 2, "{rows:?}");
      for (at, a) in rows.iter().enumerate() {
        assert!(a.x >= files.x - 0.5 && a.right() <= files.right() + 0.5 && a.y >= files.y - 0.5, "{a:?} in {files:?}");
        assert!(rows[at + 1..].iter().all(|b| a.x + 0.5 > b.right() || b.x + 0.5 > a.right() || a.y + 0.5 > b.bottom() || b.y + 0.5 > a.bottom()), "{a:?}");
      }
      app.click(W, "row:beta");
      assert_eq!(chosen(app), ["beta"]);
      let beside = rows[1].x > rows[0].right() - 1.0;
      app.key(W, if beside { "ArrowRight" } else { "ArrowDown" }, &[]);
      assert_eq!(chosen(app), ["file 2.txt"]);
      app.key(W, "End", &[]);
      let last = app.node(W, "row:zebra.pdf");
      assert!(last.on && (last.bottom() <= files.bottom() + 0.5 || last.h > files.h), "brought into sight: {last:?}");
      app.key(W, "Home", &[]);
      assert!(app.node(W, "row:alpha").y >= files.y - 0.5);
      app.key(W, "Escape", &[]);
      assert_eq!(app.look(W, "zoom").is_some(), key == "icons", "the slider is there for icons");
    });
  }
  t.run("the slider: less at its left, more at its right, then the percentage", || {
    app.run(W, "viewLarge");
    let [less, slider, more, percent] = ["zoom:less", "zoom", "zoom:more", "zoom:percent"].map(|name| app.node(W, name));
    assert!(less.right() <= slider.x + 0.5 && slider.right() <= more.x + 0.5 && more.right() <= percent.x, "{less:?} {slider:?} {more:?} {percent:?}");
    assert!((less.center().1 - slider.center().1).abs() < 0.6 && (more.center().1 - percent.center().1).abs() < 0.6);
    assert_eq!((percent.text.as_str(), percent.cut), ("100%", false));
    let before = app.node(W, "row:alpha").h;
    app.click(W, "zoom:more");
    app.click(W, "zoom:more");
    assert_eq!((way(app).1, app.node(W, "zoom:percent").text.as_str()), (120, "120%"));
    assert!(app.node(W, "row:alpha").h > before + 15.0);
    app.click(W, "zoom:less");
    assert_eq!(way(app).1, 110);
  });
  t.run("the slider follows the pointer, and the buttons end with it", || {
    let slider = app.node(W, "zoom");
    let y = slider.center().1;
    let pull = |app: &mut App, to: f64| {
      let from = app.node(W, "zoom").center();
      app.input(W, json!([{ "type": "move", "x": from.0, "y": from.1 }]));
      app.input(W, json!([{ "type": "down", "x": from.0, "y": from.1 }]));
      app.input(W, json!([{ "type": "move", "x": to, "y": y }]));
      app.input(W, json!([{ "type": "up", "x": to, "y": y }]));
    };
    pull(app, slider.right() + 60.0);
    assert!(way(app).1 == 250 && app.node(W, "zoom:more").off && !app.node(W, "zoom:less").off);
    pull(app, slider.x - 60.0);
    assert!(way(app).1 == 50 && app.node(W, "zoom:less").off && !app.node(W, "zoom:more").off);
    app.press(W, slider.center(), "left", &[], 1);
    assert_eq!(way(app).1, 150);
  });
  t.run("Ctrl and the wheel change the size, and go on to the other ways", || {
    app.run(W, "viewMedium");
    let (x, y) = app.node(W, "files").center();
    let turn = |app: &mut App, by: f64| app.input(W, json!([{ "type": "mods", "mods": ["ctrl"] }, { "type": "move", "x": x, "y": y }, { "type": "wheel", "y": by, "mods": ["ctrl"] }, { "type": "mods", "mods": [] }]));
    turn(app, 80.0);
    assert_eq!(way(app), ("icons".into(), 70));
    turn(app, -120.0);
    assert_eq!(way(app).0, "small");
    turn(app, -80.0);
    assert_eq!(way(app).0, "details");
    turn(app, 400.0);
    assert_eq!(way(app), ("icons".into(), 120));
  });
  t.run("a picture is drawn sharper as icons grow", || {
    app.run(W, "viewMedium");
    holds("the small image", || state_of(app, W)["thumbs"] == 0);
    app.click(W, "row:picture.png");
    app.run(W, "viewHuge");
    let node = app.node(W, "row:picture.png");
    let sharpness = |app: &mut App| {
      let picture = app.picture(W);
      let scale = state_of(app, W)["scale"].as_f64().unwrap_or(1.0);
      let area = |at: f64| (at * scale) as u32;
      let mut seen = HashSet::new();
      for y in area(node.y + 8.0)..area((node.y + 240.0).min(500.0)) {
        (area(node.x + 14.0)..area(node.right() - 14.0)).for_each(|x| {
          seen.insert(picture.get_pixel(x, y).0);
        });
      }
      seen.len()
    };
    holds("the large image", || state_of(app, W)["thumbs"] == 0 && sharpness(app) > 2000);
  });
  t.run("compact view brings files closer together", || {
    for (id, _) in WAYS {
      app.run(W, id);
      app.key(W, "Home", &[]);
      let loose = app.node(W, "row:alpha").h;
      app.run(W, "compact");
      let tight = app.node(W, "row:alpha").h;
      app.run(W, "compact");
      assert!(tight < loose, "{id}: {tight} and {loose}");
    }
  });
  t.run("check boxes choose several files without Ctrl, in every way", || {
    app.run(W, "checkboxes");
    for (id, _) in WAYS.into_iter().skip(1) {
      app.run(W, id);
      app.key(W, "Escape", &[]);
      for name in ["alpha", "file 2.txt"] {
        let row = app.node(W, &format!("row:{name}"));
        app.input(W, json!([{ "type": "move", "x": row.center().0, "y": row.center().1 }]));
        app.click(W, &format!("check:{name}"));
      }
      assert_eq!(chosen(app), ["alpha", "file 2.txt"], "{id}");
      app.click(W, "check:alpha");
      assert_eq!(chosen(app), ["file 2.txt"], "{id}");
      app.click_with(W, "check:file 2.txt", "left", &[], 2);
      assert_eq!(here(app, W), lab.text(""), "a box pressed twice opens nothing");
    }
    app.run(W, "checkboxes");
    app.key(W, "Escape", &[]);
  });
  t.run("a new name can be typed in every way", || {
    for (id, _) in WAYS {
      app.run(W, id);
      app.key(W, "Home", &[]);
      app.click(W, "row:beta");
      app.key(W, "F2", &[]);
      let (field, row) = (app.node(W, "rename"), app.node(W, "row:beta"));
      assert!(field.x >= row.x - 0.5 && field.right() <= row.right() + 0.5 && field.y >= row.y && field.bottom() <= row.bottom() + 0.5, "{id}: {field:?} in {row:?}");
      app.key(W, "Escape", &[]);
      assert!(app.look(W, "rename").is_none());
    }
  });
  t.run("a long list runs sideways, and stays in sight when the way changes", || {
    let many = lab.at("many");
    fs::create_dir_all(&many).expect("a folder");
    (0..400).for_each(|i| fs::write(many.join(format!("n{i:03}.txt")), "").expect("a file"));
    lists(app, "many", true);
    address(app, &lab.text("many"));
    holds("the folder", || names(app).len() == 400);
    app.run(W, "viewList");
    let files = app.node(W, "files");
    let (x, y) = files.center();
    app.input(W, json!([{ "type": "move", "x": x, "y": y }, { "type": "wheel", "y": -900 }]));
    holds("the list to have moved on", || app.look(W, "row:n000.txt").is_none());
    // The wheel glides to its end; what is left of it would move the list later.
    let mut last = Vec::new();
    holds("the list to stand still", || {
      std::thread::sleep(Duration::from_millis(150));
      let now: Vec<String> = rows(app).iter().map(|row| format!("{} {:.1}", row.name, row.x)).collect();
      std::mem::replace(&mut last, now.clone()) == now
    });
    app.key(W, "End", &[]);
    let last = app.node(W, "row:n399.txt");
    assert!(last.on && last.right() <= files.right() + 0.5, "{last:?}");
    app.key(W, "ArrowLeft", &[]);
    app.key(W, "ArrowUp", &[]);
    let middle = chosen(app).pop().expect("one");
    for (id, _) in WAYS.into_iter().rev() {
      app.run(W, id);
      assert!(app.look(W, &format!("row:{middle}")).is_some(), "{middle} is out of sight in {id}");
    }
  });
}

fn windows(t: &mut Tests, exe: &Path) {
  let lab = Lab::new();
  let mut app = Some(lab.open(exe));

  t.run("a second window opens a step aside; closing it leaves the first", || {
    let app = app.as_mut().expect("running");
    app.key(W, "N", &["ctrl"]);
    holds("a second window", || app.explorers().len() == 2);
    let second = app.explorers().pop().expect("two");
    let (a, b) = (state_of(app, W), state_of(app, &second));
    assert!(b["x"].as_f64() > a["x"].as_f64() && b["y"].as_f64() > a["y"].as_f64());
    holds("its list", || !texts(&state_of(app, &second)["entries"]).is_empty());
    app.click(&second, "tool:close");
    assert_eq!(app.explorers(), [W]);
  });
  t.run("eight windows at most, and the ninth is refused in words", || {
    let app = app.as_mut().expect("running");
    (0..8).for_each(|_| app.run(W, "newWindow"));
    assert_eq!(app.explorers().len(), 8);
    assert!(!app.node(W, "toast").text.is_empty());
    for window in app.explorers().iter().filter(|name| *name != W) {
      app.ask(json!({ "do": "close", "window": window }));
    }
    assert_eq!(app.explorers(), [W]);
  });
  t.run("closing the last window keeps the program in the tray", || {
    let app = app.as_mut().expect("running");
    app.click(W, "tool:close");
    assert_eq!(state_of(app, W)["shown"], false);
    app.ask(json!({ "do": "tray" }));
    app.click("menu", "menu:showWindows");
    assert_eq!(state_of(app, W)["shown"], true);
  });
  t.run("starting it again with a folder opens that folder in a new tab", || {
    let app = app.as_mut().expect("running");
    app.ask(json!({ "do": "again", "path": lab.text("beta") }));
    holds("the tab", || here(app, W) == lab.text("beta") && texts(&state_of(app, W)["tabs"]).len() == 2);
    app.key(W, "Tab", &["ctrl"]);
    assert_eq!(here(app, W), lab.text(""));
  });
  t.run("after a restart the window, its folders and view are back", || {
    let mut own = app.take().expect("running");
    own.click(W, "cmd:viewLarge");
    own.click(W, "zoom:more");
    let (config, log) = own.quit();
    assert_eq!(log.trim(), "", "nothing went wrong all the while");
    let app = app.insert(App::launch(exe, Start { config: Some(config), index: &[lab.path()], ..Start::default() }));
    shows(app, &START);
    assert_eq!((texts(&state_of(app, W)["tabs"]).len(), app.node(W, "files").text.as_str()), (2, "icons"));
    assert_eq!(app.node(W, "zoom:percent").text, "110%");
    assert_eq!(state_of(app, W)["width"].as_f64().map(|width| width / state_of(app, W)["scale"].as_f64().unwrap_or(1.0)), Some(900.0));
  });
  t.run("the folder used last is remembered: in a new window and after a restart", || {
    let mut own = app.take().expect("running");
    own.click_with(W, "row:alpha", "left", &[], 2);
    holds("the folder to open", || here(&mut own, W) == lab.text("alpha"));
    own.key(W, "N", &["ctrl"]);
    holds("a second window", || own.explorers().len() == 2);
    let second = own.explorers().pop().expect("two");
    assert_eq!(here(&mut own, &second), lab.text("alpha"));
    own.click(&second, "tool:close");
    let (config, _) = own.quit();
    let app = app.insert(App::launch(exe, Start { config: Some(config), index: &[lab.path()], ..Start::default() }));
    shows(app, &["inner"]);
  });
  t.run("when that folder is gone, the nearest one above it opens", || {
    let (config, _) = app.take().expect("running").quit();
    fs::remove_dir_all(lab.at("alpha")).expect("gone");
    let app = app.insert(App::launch(exe, Start { config: Some(config), index: &[lab.path()], ..Start::default() }));
    holds("the folder above", || here(app, W) == lab.text(""));
    shows(app, &START[1..]);
  });
  drop(app.take());
  #[cfg(windows)]
  t.run("a real window comes up, is drawn, and hides again", || {
    let mut app = App::launch(exe, Start { windows: json!({ "windows": [{ "tabs": [lab.text("")], "width": 520, "height": 360 }] }), index: &[lab.path()], shown: true, ..Start::default() });
    holds("the window to be visible", || on_screen(app.id()) == 1);
    holds("its list to be drawn", || app.look(W, "row:beta").is_some());
    app.ask(json!({ "do": "close", "window": W }));
    holds("the window to hide", || on_screen(app.id()) == 0);
    let (_, log) = app.quit();
    assert_eq!(log.trim(), "");
  });
}
