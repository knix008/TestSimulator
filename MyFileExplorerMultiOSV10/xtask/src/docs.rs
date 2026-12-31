//! Takes the pictures in doc/images from the real program, in both languages, with made-up
//! files. Everything it makes elsewhere is removed again.

use crate::drive::{holds, App, Start};
use crate::{program, root, text_of, Done};
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

struct Words {
  language: &'static str,
  name: &'static str,
  folders: [&'static str; 4],
  files: [(&'static str, usize); 6],
  deep: [&'static str; 3],
  find: &'static str,
}

const BOTH: [Words; 2] = [
  Words {
    language: "ko",
    name: "내 파일",
    folders: ["문서", "사진", "음악", "프로젝트"],
    files: [("계획 2.txt", 420), ("계획 10.txt", 1300), ("2026 보고서.pdf", 284_000), ("예산.xlsx", 48_200), ("발표 자료.pptx", 921_000), ("여행.zip", 5_200_000)],
    deep: ["문서/보관/지난 보고서.docx", "프로젝트/시안/보고서 초안.md", "프로젝트/보고서 표지.png"],
    find: "보고서",
  },
  Words {
    language: "en",
    name: "My files",
    folders: ["Documents", "Music", "Pictures", "Projects"],
    files: [("plan 2.txt", 420), ("plan 10.txt", 1300), ("2026 report.pdf", 284_000), ("budget.xlsx", 48_200), ("slides.pptx", 921_000), ("travel.zip", 5_200_000)],
    deep: ["Documents/archive/old report.docx", "Projects/drafts/report draft.md", "Projects/report cover.png"],
    find: "report",
  },
];

fn shoot(exe: &Path, words: &Words) -> Done {
  // Not in a user's folder, because the path is in the picture.
  let base = std::env::var_os("PUBLIC").map_or_else(std::env::temp_dir, PathBuf::from);
  let base = tempfile::Builder::new().prefix("mfe-").tempdir_in(base).map_err(text_of)?;
  let lab = base.path().join(words.name);
  let write = |name: &str, bytes: &[u8]| {
    let path = name.split('/').fold(lab.clone(), |path, part| path.join(part));
    fs::create_dir_all(path.parent().expect("inside")).and_then(|()| fs::write(path, bytes)).map_err(text_of)
  };
  for folder in words.folders {
    fs::create_dir_all(lab.join(folder)).map_err(text_of)?;
  }
  for (name, size) in words.files {
    write(name, &vec![0; size])?;
  }
  let icon = fs::read(root().join("assets/icon.png")).map_err(text_of)?;
  for name in words.deep.iter().chain(&["logo.png"]) {
    write(name, if name.ends_with(".png") { &icon } else { &[b'x'; 2000] })?;
  }
  let mut app = App::launch(
    exe,
    Start {
      settings: json!({ "language": words.language, "favorites": [lab.join(words.folders[3])] }),
      windows: json!({ "windows": [{ "tabs": [&lab, &lab.join(words.folders[0])], "active": 0, "width": 860, "height": 620 }] }),
      index: &[&lab],
      ..Start::default()
    },
  );
  let save = |app: &mut App, window: &str, name: &str| {
    // Nothing should look touched by a pointer.
    app.input(window, json!([{ "type": "move", "x": -5, "y": -5 }]));
    app.picture(window).save(root().join(format!("doc/images/{name}.{}.png", words.language))).map_err(text_of)
  };
  let entries = |app: &mut App| app.window("w1").and_then(|own| own["entries"].as_array().map(Vec::len)).unwrap_or(0);
  holds("the folder", || entries(&mut app) == 11);
  holds("the index", || app.state()["index"][0]["state"] == "ready");
  holds("the drives", || app.nodes("w1").iter().any(|node| node.name.starts_with("space:")));
  save(&mut app, "w1", "main")?;

  app.click("w1", "cmd:viewLarge");
  holds("the picture's own image", || app.window("w1").is_some_and(|own| own["thumbs"] == 0));
  std::thread::sleep(Duration::from_millis(300));
  save(&mut app, "w1", "icons")?;
  app.click("w1", "cmd:viewDetails");
  app.click("w1", "cmd:view");
  holds("the menu of ways to show files", || app.window("menu").is_some());
  save(&mut app, "menu", "view-menu")?;
  app.key("menu", "Escape", &[]);

  app.key("w1", "F", &["ctrl"]);
  app.text("w1", words.find);
  holds("four hits", || entries(&mut app) == 4);
  save(&mut app, "w1", "search")?;
  app.click("w1", "clear");
  holds("the folder again", || entries(&mut app) == 11);

  let row = format!("row:{}", words.files[1].0);
  app.click_with("w1", &row, "right", &[], 1);
  holds("the menu", || app.window("menu").is_some());
  save(&mut app, "menu", "menu")?;
  app.key("menu", "Escape", &[]);

  app.run("w1", "settings");
  holds("the settings", || app.window("settings").is_some());
  for page in ["general", "look", "files", "searchTab"] {
    app.click("settings", &format!("page:{page}"));
    save(&mut app, "settings", &format!("settings-{}", if page == "searchTab" { "search" } else { page }))?;
  }
  app.quit();
  Ok(())
}

pub fn run() -> Done {
  let exe = program(false)?;
  fs::create_dir_all(root().join("doc/images")).map_err(text_of)?;
  for words in &BOTH {
    shoot(&exe, words)?;
  }
  println!("doc/images: {} pictures", fs::read_dir(root().join("doc/images")).map_err(text_of)?.count());
  Ok(())
}
