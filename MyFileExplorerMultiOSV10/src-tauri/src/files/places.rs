//! Drives, and what kind of disk a path is on.

use serde::Serialize;
use std::path::Path;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Drive {
  pub path: String,
  /// The volume's own name; empty when it has none.
  pub label: String,
  /// fixed, removable, network or optical.
  pub kind: &'static str,
  pub total: u64,
  pub free: u64,
}

/// A path as Windows wants it: ending in NUL, and in the long form when it is long.
#[cfg(windows)]
pub fn wide(path: &Path) -> Vec<u16> {
  use std::os::windows::ffi::OsStrExt;
  let plain: Vec<u16> = path.as_os_str().encode_wide().map(|c| if c == b'/' as u16 { b'\\' as u16 } else { c }).collect();
  let text = String::from_utf16_lossy(&plain[..plain.len().min(4)]);
  let prefix = match () {
    _ if plain.len() < 240 || text.starts_with(r"\\?") || text.starts_with(r"\\.") => "",
    _ if text.starts_with(r"\\") => r"\\?\UNC",
    _ => r"\\?\",
  };
  let skip = if prefix.ends_with("UNC") { 1 } else { 0 };
  prefix.encode_utf16().chain(plain.into_iter().skip(skip)).chain([0]).collect()
}

#[cfg(windows)]
fn drive_kind(root: &str) -> Option<&'static str> {
  // SAFETY: the string ends in NUL.
  match unsafe { windows_sys::Win32::Storage::FileSystem::GetDriveTypeW(wide(Path::new(root)).as_ptr()) } {
    2 => Some("removable"),
    3 | 6 => Some("fixed"),
    4 => Some("network"),
    5 => Some("optical"),
    _ => None,
  }
}

#[cfg(windows)]
pub fn drives() -> Vec<Drive> {
  use windows_sys::Win32::Storage::FileSystem::{GetDiskFreeSpaceExW, GetLogicalDrives, GetVolumeInformationW};
  // SAFETY: no arguments.
  let mask = unsafe { GetLogicalDrives() };
  let mut list = Vec::new();
  for letter in (0..26u8).filter(|i| mask & (1 << i) != 0).map(|i| (b'A' + i) as char) {
    let path = format!("{letter}:\\");
    let Some(kind) = drive_kind(&path) else { continue };
    let root = wide(Path::new(&path));
    let mut name = [0u16; 64];
    let (mut free, mut total) = (0u64, 0u64);
    // SAFETY: the buffers outlive the calls and their real lengths are passed; the rest may be null.
    let ready = unsafe {
      GetVolumeInformationW(root.as_ptr(), name.as_mut_ptr(), name.len() as u32, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), 0) != 0
        && GetDiskFreeSpaceExW(root.as_ptr(), &mut free, &mut total, std::ptr::null_mut()) != 0
    };
    // An empty card reader or disc drive has a letter but nothing to open.
    if !ready && matches!(kind, "removable" | "optical") {
      continue;
    }
    let length = name.iter().position(|c| *c == 0).unwrap_or(0);
    list.push(Drive { path, label: String::from_utf16_lossy(&name[..length]), kind, total, free });
  }
  list
}

/// Changes when a drive comes or goes. Cheap enough to ask every few seconds.
#[cfg(windows)]
pub fn drive_key() -> String {
  // SAFETY: no arguments.
  unsafe { windows_sys::Win32::Storage::FileSystem::GetLogicalDrives() }.to_string()
}

#[cfg(not(windows))]
pub fn drives() -> Vec<Drive> {
  let disks = sysinfo::Disks::new_with_refreshed_list();
  let mut list: Vec<Drive> = disks
    .iter()
    .filter(|disk| is_shown(disk.mount_point(), &disk.file_system().to_string_lossy()))
    .map(|disk| {
      let mount = disk.mount_point();
      Drive {
        path: mount.to_string_lossy().into_owned(),
        label: mount.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        kind: if disk.is_removable() { "removable" } else { "fixed" },
        total: disk.total_space(),
        free: disk.available_space(),
      }
    })
    .collect();
  list.sort_by(|a, b| a.path.cmp(&b.path));
  list.dedup_by(|a, b| a.path == b.path);
  list
}

/// The root and what a person plugged in or mounted, not the system's own mounts.
#[cfg(not(windows))]
fn is_shown(mount: &Path, file_system: &str) -> bool {
  let path = mount.to_string_lossy();
  !matches!(file_system, "tmpfs" | "devtmpfs" | "squashfs" | "overlay")
    && (path == "/" || path == "/home" || ["/media/", "/run/media/", "/mnt/", "/Volumes/"].iter().any(|top| path.starts_with(top)))
}

#[cfg(not(windows))]
pub fn drive_key() -> String {
  drives().into_iter().map(|d| d.path).collect::<Vec<_>>().join("|")
}

#[cfg(windows)]
fn kind_at(path: &Path) -> Option<&'static str> {
  use std::path::{Component, Prefix};
  match path.components().next() {
    Some(Component::Prefix(prefix)) => match prefix.kind() {
      Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => drive_kind(&format!("{}:\\", letter as char)),
      _ => Some("network"),
    },
    _ => None,
  }
}

/// Windows deletes for good, without a word, where a disk keeps no recycle bin. Only fixed
/// drives surely have one, so elsewhere the reader is asked about a permanent deletion instead.
#[cfg(windows)]
pub fn has_trash(path: &Path) -> bool {
  kind_at(path) == Some("fixed")
}

#[cfg(not(windows))]
pub fn has_trash(_path: &Path) -> bool {
  true
}

/// A watched folder keeps its disk busy, and a removable one could then not be ejected.
#[cfg(windows)]
pub fn can_watch(path: &Path) -> bool {
  kind_at(path) == Some("fixed")
}

#[cfg(not(windows))]
pub fn can_watch(path: &Path) -> bool {
  !["/media/", "/run/media/", "/Volumes/"].iter().any(|top| path.starts_with(top))
}

/// Tells one disk from another that is later mounted in the same place.
#[cfg(windows)]
pub fn volume_id(root: &Path) -> u64 {
  use windows_sys::Win32::Storage::FileSystem::GetVolumeInformationW;
  let top: std::path::PathBuf = root.components().take(2).collect();
  let mut serial = 0u32;
  // SAFETY: the path ends in NUL, `serial` outlives the call, and everything else may be null.
  unsafe { GetVolumeInformationW(wide(&top).as_ptr(), std::ptr::null_mut(), 0, &mut serial, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), 0) };
  serial.into()
}

#[cfg(unix)]
pub fn volume_id(root: &Path) -> u64 {
  use std::os::unix::fs::MetadataExt;
  root.metadata().map_or(0, |meta| meta.dev())
}

/// Whether moving from one path to the other is a rename. Unknown counts as no.
pub fn same_disk(a: &Path, b: &Path) -> bool {
  #[cfg(windows)]
  {
    let prefix = |path: &Path| path.components().next().map(|c| c.as_os_str().to_ascii_uppercase());
    prefix(a).is_some() && prefix(a) == prefix(b)
  }
  #[cfg(unix)]
  {
    use std::os::unix::fs::MetadataExt;
    matches!((a.symlink_metadata(), b.metadata()), (Ok(a), Ok(b)) if a.dev() == b.dev())
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn the_system_drive_is_listed_with_its_space() {
    let root = if cfg!(windows) { format!("{}\\", std::env::var("SystemDrive").unwrap()) } else { "/".into() };
    let list = drives();
    let system = list.iter().find(|d| d.path == root).expect("the system drive");
    assert!(system.total > 0 && system.free <= system.total);
    assert_eq!(drive_key(), drive_key());
  }

  #[test]
  fn one_disk_is_recognised() {
    let dir = tempfile::tempdir().unwrap();
    assert!(same_disk(dir.path(), dir.path()));
    #[cfg(windows)]
    {
      assert!(same_disk(Path::new("c:\\a"), Path::new("C:\\b")));
      assert!(!same_disk(Path::new("C:\\a"), Path::new("D:\\b")));
      assert!(!has_trash(Path::new("\\\\server\\share\\x")));
      assert!(has_trash(dir.path()));
    }
  }

  #[cfg(windows)]
  #[test]
  fn long_paths_take_the_long_form() {
    let show = |path: &str| String::from_utf16(&wide(Path::new(path))).unwrap();
    assert_eq!(show("C:/a"), "C:\\a\0");
    let long = "x".repeat(300);
    assert_eq!(show(&format!("C:\\{long}")), format!("\\\\?\\C:\\{long}\0"));
    assert_eq!(show(&format!("\\\\srv\\{long}")), format!("\\\\?\\UNC\\srv\\{long}\0"));
  }
}
