//! One copy runs at a time. A second start hands its folder to the first and ends.
//!
//! The first copy keeps a lock on a file for as long as it runs, listens on a local port, and
//! writes that port and a secret beside the lock; only this user can read the settings folder.

use crate::Post;
use std::fs::{self, File, OpenOptions};
use std::hash::{BuildHasher, RandomState};
use std::io::{BufRead, BufReader, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

const LOCK: &str = "running.lock";
const PORT: &str = "running.port";
/// Said in place of a folder; no path begins like this.
pub const QUIT: &str = "--quit";
const PATIENCE: Duration = Duration::from_secs(3);

pub struct First {
  _lock: Option<File>,
  listener: Option<(TcpListener, String)>,
  port: PathBuf,
}

/// None when another copy runs; it has then been told.
pub fn claim(dir: &Path, folder: Option<&str>) -> Option<First> {
  let lock = OpenOptions::new().create(true).truncate(false).write(true).open(dir.join(LOCK));
  let port = dir.join(PORT);
  let lock = match lock {
    Ok(lock) => lock,
    Err(error) => {
      // Better two copies than none.
      eprintln!("MyFileExplorer: {LOCK}: {error}");
      return Some(First { _lock: None, listener: None, port });
    }
  };
  if lock.try_lock().is_err() {
    tell(&port, folder);
    return None;
  }
  let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).ok().and_then(|listener| {
    let secret: String = (0..4).map(|_| format!("{:016x}", RandomState::new().hash_one(std::time::Instant::now()))).collect();
    let number = listener.local_addr().ok()?.port();
    fs::write(&port, format!("{number}\n{secret}\n")).ok()?;
    Some((listener, secret))
  });
  Some(First { _lock: Some(lock), listener, port })
}

/// Asks the running copy to end and waits for that. An installer does this.
pub fn quit(dir: &Path) {
  if claim(dir, Some(QUIT)).is_some() {
    return;
  }
  for _ in 0..100 {
    std::thread::sleep(Duration::from_millis(100));
    let free = OpenOptions::new().write(true).open(dir.join(LOCK)).is_ok_and(|lock| lock.try_lock().is_ok());
    if free {
      return;
    }
  }
}

fn tell(port: &Path, folder: Option<&str>) {
  // The first copy may still be starting.
  for _ in 0..20 {
    let sent = fs::read_to_string(port).ok().and_then(|text| {
      let mut lines = text.lines();
      let number: u16 = lines.next()?.parse().ok()?;
      let secret = lines.next()?;
      let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, number)).ok()?;
      // Whoever was started by the user may bring a window forward, and may pass that on.
      #[cfg(windows)]
      // SAFETY: a plain number; it means any process.
      unsafe {
        windows_sys::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow(u32::MAX);
      }
      stream.write_all(format!("{secret}\n{}\n", folder.unwrap_or_default()).as_bytes()).ok()
    });
    if sent.is_some() {
      return;
    }
    std::thread::sleep(Duration::from_millis(100));
  }
}

impl First {
  pub fn listen(&mut self, post: Post) {
    let Some((listener, secret)) = self.listener.take() else { return };
    std::thread::spawn(move || {
      for stream in listener.incoming().flatten() {
        let _ = stream.set_read_timeout(Some(PATIENCE));
        let mut lines = BufReader::new(std::io::Read::take(stream, 70_000)).lines().map_while(Result::ok);
        if lines.next().as_deref() != Some(&secret) {
          continue;
        }
        let said = lines.next();
        if said.as_deref() == Some(QUIT) {
          post.send(|app| app.quit());
          continue;
        }
        let folder = said.filter(|folder| Path::new(folder).is_dir());
        post.send(move |app| app.started_again(folder));
      }
    });
  }
}

impl Drop for First {
  fn drop(&mut self) {
    let _ = fs::remove_file(&self.port);
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_second_copy_hands_its_folder_over_and_a_third_can_start_later() {
    let dir = tempfile::tempdir().unwrap();
    let mut first = claim(dir.path(), None).expect("nobody else is here");
    let (listener, secret) = first.listener.take().unwrap();
    assert!(claim(dir.path(), Some("/some/folder")).is_none());
    let (stream, _) = listener.accept().unwrap();
    let said: Vec<String> = BufReader::new(stream).lines().map_while(Result::ok).collect();
    assert_eq!(said, [secret, "/some/folder".into()]);
    drop(first);
    assert!(claim(dir.path(), None).is_some());
  }
}
