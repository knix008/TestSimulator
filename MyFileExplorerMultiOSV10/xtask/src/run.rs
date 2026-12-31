//! `cargo xtask run`: the program from source, on the screen, with the reader's own settings.

use crate::{program, text_of, Done};
use std::process::Command;
use std::time::Duration;

pub fn run(args: &[&str]) -> Done {
  let exe = program(false)?;
  // One copy runs at a time, and a second would only wake the first, which may be older.
  Command::new(&exe).arg("--quit").status().map_err(text_of)?;
  let mut child = Command::new(&exe).args(args).spawn().map_err(text_of)?;
  std::thread::sleep(Duration::from_millis(1500));
  match child.try_wait().map_err(text_of)? {
    Some(state) if !state.success() => Err(format!("the program ended at once: {state}")),
    _ => {
      println!("MyFileExplorer runs. To end it, choose Exit in its tray menu.");
      Ok(())
    }
  }
}
