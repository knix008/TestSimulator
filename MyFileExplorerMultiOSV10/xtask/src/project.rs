//! Things that have to agree with each other across files.

use crate::report::Test;
use crate::test::Tests;
use crate::{root, version};
use std::fs;
use std::path::{Path, PathBuf};

fn read(name: &str) -> String {
  fs::read_to_string(root().join(name)).unwrap_or_else(|error| panic!("{name}: {error}"))
}

fn under(dir: &Path, all: &mut Vec<PathBuf>) {
  for item in fs::read_dir(dir).into_iter().flatten().flatten() {
    if item.path().is_dir() { under(&item.path(), all) } else { all.push(item.path()) }
  }
}

fn files(dirs: &[&str]) -> Vec<PathBuf> {
  let mut all = Vec::new();
  dirs.iter().for_each(|dir| under(&root().join(dir), &mut all));
  all
}

pub fn tests() -> Vec<Test> {
  let mut t = Tests::default();
  t.run("the installer uses this program's own names", || {
    let script = read("installer/windows.nsi");
    let program = read("src/main.rs").split_once("NAME: &str = \"").and_then(|(_, rest)| rest.split('"').next().map(String::from)).expect("a name");
    assert!(script.contains(&format!("!define NAME \"{program}\"")));
    assert!(script.contains("!define EXE \"myfileexplorer.exe\"") && read("Cargo.toml").contains("name = \"myfileexplorer\""));
    let flag = |file: &str, name: &str| read(file).split_once(&format!("{name}: &str = \"")).and_then(|(_, rest)| rest.split('"').next().map(String::from)).expect("a flag");
    assert!(script.contains(&flag("src/instance.rs", "QUIT")) && script.contains(&flag("src/autostart.rs", "LOGIN_FLAG")));
  });
  t.run("the installer never deletes a folder the reader chose with all that is in it", || {
    let script = read("installer/windows.nsi");
    let whole: Vec<&str> = script.lines().filter(|line| line.contains("RMDir /r")).collect();
    assert!(whole.len() >= 3 && whole.iter().all(|line| !line.contains("INSTDIR") && !line.contains("$R")), "{whole:?}");
  });
  t.run("the installer says everything in both languages", || {
    let script = read("installer/windows.nsi");
    let of = |language: &str| script.lines().filter(|line| line.starts_with("LangString") && line.contains(language)).filter_map(|line| line.split(' ').nth(1)).collect::<Vec<_>>();
    assert!(of("LANG_KOREAN").len() > 8);
    assert_eq!(of("LANG_KOREAN"), of("LANG_ENGLISH"));
  });
  t.run("the version is written in one place, and the title takes it from there", || {
    let version = version().expect("a version");
    assert!(read("src/main.rs").contains("concat!(\"MyFileExplorer V\", env!(\"CARGO_PKG_VERSION\"))"));
    let written: Vec<PathBuf> = files(&["src", "xtask"]).into_iter().filter(|path| fs::read_to_string(path).is_ok_and(|text| text.contains(&version))).collect();
    assert!(written.is_empty(), "{written:?}");
    assert!(!read("installer/windows.nsi").contains(&version));
  });
  t.run("nothing but Rust: no scripts of other languages", || {
    let odd: Vec<PathBuf> = files(&["src", "xtask", "installer", "assets", "doc", ".cargo"]).into_iter().filter(|path| path.extension().is_some_and(|ext| ["js", "mjs", "ts", "py", "html", "css", "ps1", "sh"].iter().any(|bad| ext == *bad))).collect();
    assert!(odd.is_empty(), "{odd:?}");
    assert!(!root().join("package.json").exists());
  });
  t.run("build, clean, test and run have a script for every system", || {
    for name in ["build", "clean", "test", "run"] {
      let (windows, other) = (read(&format!("{name}.cmd")), read(&format!("{name}.sh")));
      // Cleaning needs no compiler, or it would first build what it takes away.
      let fine = if name == "clean" { !windows.contains("where cargo") && [&windows, &other].iter().all(|text| ["target", ".exe", ".dmg", ".deb", ".tar.gz"].iter().all(|made| text.contains(made))) } else { windows.contains(&format!("cargo xtask {name} %*")) && other.contains(&format!("cargo xtask {name} \"$@\"")) };
      assert!(fine, "{name}");
      assert!(windows.is_ascii() && windows.lines().count() == windows.matches("\r\n").count() && !other.contains('\r'), "{name}: line ends");
    }
  });
  t.run("each manual has its twin, and every picture in them exists", || {
    for name in ["Tutorial", "UsersGuide"] {
      for file in [format!("doc/{name}.md"), format!("doc/{name}.en.md")] {
        let text = read(&file);
        let pictures: Vec<&str> = text.split("](").skip(1).filter_map(|rest| rest.split(')').next()).filter(|path| path.ends_with(".png")).collect();
        assert!(pictures.iter().all(|path| root().join("doc").join(path).is_file()), "{file}: {pictures:?}");
      }
      let count = |file: String| read(&file).lines().filter(|line| line.starts_with('#') || line.starts_with("![")).count();
      assert_eq!(count(format!("doc/{name}.md")), count(format!("doc/{name}.en.md")), "{name}: the same parts");
    }
  });
  t.0
}
