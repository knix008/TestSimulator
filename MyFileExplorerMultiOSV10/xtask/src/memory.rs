//! What the finished program takes, with a window open and every local disk indexed.

use crate::drive::{App, Start};
use crate::{program, Done};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// Memory that is the process's own, and all it has in use, in bytes.
#[cfg(windows)]
fn taken(process: u32) -> (usize, usize) {
  use windows_sys::Win32::Foundation::CloseHandle;
  use windows_sys::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX};
  use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_READ};
  let mut info = PROCESS_MEMORY_COUNTERS_EX::default();
  // SAFETY: the structure is as long as said, and the handle is closed again.
  unsafe {
    let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, 0, process);
    K32GetProcessMemoryInfo(handle, &mut info as *mut _ as *mut PROCESS_MEMORY_COUNTERS, std::mem::size_of_val(&info) as u32);
    CloseHandle(handle);
  }
  (info.PrivateUsage, info.WorkingSetSize)
}

#[cfg(not(windows))]
fn taken(process: u32) -> (usize, usize) {
  let text = std::fs::read_to_string(format!("/proc/{process}/status")).unwrap_or_default();
  let of = |key: &str| text.lines().find_map(|line| line.strip_prefix(key)?.split_whitespace().next()?.parse::<usize>().ok()).unwrap_or(0) * 1024;
  (of("RssAnon:"), of("VmRSS:"))
}

fn disks() -> Vec<PathBuf> {
  if let Some(list) = std::env::var_os("MFE_ROOTS") {
    return std::env::split_paths(&list).collect();
  }
  if cfg!(windows) { ["C:\\", "D:\\"].iter().map(PathBuf::from).filter(|root| root.exists()).collect() } else { vec!["/".into()] }
}

fn say(app: &App, what: &str) {
  let (own, all) = taken(app.id());
  println!("{what:<44}{:>9.1} MB own{:>9.1} MB in use", own as f64 / 1048576.0, all as f64 / 1048576.0);
}

fn wait(app: &mut App, state: &str) -> Vec<Value> {
  loop {
    let disks = app.state()["index"].as_array().cloned().unwrap_or_default();
    if !disks.is_empty() && disks.iter().all(|disk| disk["state"] == state) {
      return disks;
    }
    std::thread::sleep(Duration::from_millis(100));
  }
}

pub fn run() -> Done {
  let exe = program(true)?;
  let home = tempfile::tempdir().map_err(crate::text_of)?;
  std::fs::write(home.path().join("a.txt"), "a").map_err(crate::text_of)?;
  let roots = disks();
  let roots: Vec<&Path> = roots.iter().map(PathBuf::as_path).collect();
  let windows = json!({ "windows": [{ "tabs": [home.path()], "width": 860, "height": 620 }] });
  let start = |config| Start { config, windows: windows.clone(), index: &roots, shown: true, ..Start::default() };
  let mut app = App::launch(&exe, start(None));
  say(&app, "a window, before the disks are read");
  let began = Instant::now();
  let disks = wait(&mut app, "ready");
  let names: u64 = disks.iter().filter_map(|disk| disk["count"].as_u64()).sum();
  println!("{names} names read in {:.1} s", began.elapsed().as_secs_f64());
  std::thread::sleep(Duration::from_secs(3));
  say(&app, "every disk indexed");
  let (config, _) = app.quit();
  let mut app = App::launch(&exe, start(Some(config)));
  wait(&mut app, "ready");
  std::thread::sleep(Duration::from_secs(2));
  say(&app, "started again, from the saved lists");
  app.ask(json!({ "do": "run", "window": "w1", "command": "search" }));
  app.click("w1", "scope");
  for words in ["readme", "config.json", "e"] {
    let began = Instant::now();
    app.text("w1", words);
    while app.window("w1").is_none_or(|own| own["busy"] == true || own["query"] != words) {
      std::thread::sleep(Duration::from_millis(2));
    }
    say(&app, &format!("searched \"{words}\" in {} ms", began.elapsed().as_millis()));
    app.key("w1", "Backspace", &["ctrl"]);
    app.key("w1", "A", &["ctrl"]);
  }
  std::thread::sleep(Duration::from_secs(4));
  app.key("w1", "Escape", &[]);
  say(&app, "after searching");
  for _ in 0..3 {
    app.run("w1", "newWindow");
  }
  say(&app, "with four windows");
  Ok(())
}
