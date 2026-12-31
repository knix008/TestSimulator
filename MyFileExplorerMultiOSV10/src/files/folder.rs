//! Reading one folder for the index: its date and its names, with a single opening of it.

use super::index::{Found, DIR, HIDDEN};
use std::path::Path;
use std::time::UNIX_EPOCH;

/// A folder's own date, which moves when something in it is added, removed or renamed.
/// 0 where that cannot be relied on, and then the folder is always read.
fn stamp(meta: std::io::Result<std::fs::Metadata>) -> u64 {
  let time = meta.and_then(|meta| meta.modified()).ok();
  time.and_then(|time| time.duration_since(UNIX_EPOCH).ok()).map_or(0, |time| time.as_nanos() as u64)
}

/// The folder's date and content. The content is None when the date is still `known`. The whole
/// answer is None when the folder cannot be read. `device` is the disk to stay on.
#[cfg(not(windows))]
pub fn read(path: &Path, known: Option<u64>, root: &Path, device: u64) -> Option<(u64, Option<Vec<Found>>)> {
  // The date is taken before the reading: a change in between shows up as a newer date.
  let date = stamp(std::fs::metadata(path));
  if known.is_some_and(|known| known != 0 && known == date) {
    return Some((date, None));
  }
  let mut list = Vec::new();
  for item in std::fs::read_dir(path).ok()? {
    // A list cut short by an error would look like deleted files.
    let item = item.ok()?;
    let Ok(name) = item.file_name().into_string() else { continue };
    let folder = item.file_type().is_ok_and(|kind| kind.is_dir());
    if folder && !enters(&item, root, device) {
      continue;
    }
    let hidden = super::listing::is_hidden(&name, None);
    list.push(Found { name, flags: if folder { DIR } else { 0 } | if hidden { HIDDEN } else { 0 } });
  }
  Some((date, Some(list)))
}

/// The system's own trees are not files, and the same disk shows up again in there.
#[cfg(target_os = "macos")]
fn enters(item: &std::fs::DirEntry, root: &Path, _device: u64) -> bool {
  root != Path::new("/") || !["/System/Volumes", "/Volumes", "/dev", "/.vol", "/private/var/vm"].iter().any(|skip| item.path() == Path::new(skip))
}

/// Other disks mounted on the way have an index of their own; /proc and the like need none.
#[cfg(target_os = "linux")]
fn enters(item: &std::fs::DirEntry, _root: &Path, device: u64) -> bool {
  use std::os::unix::fs::MetadataExt;
  item.metadata().is_ok_and(|meta| meta.dev() == device)
}

#[cfg(windows)]
pub fn read(path: &Path, known: Option<u64>, _root: &Path, _device: u64) -> Option<(u64, Option<Vec<Found>>)> {
  use std::os::windows::fs::OpenOptionsExt;
  use std::os::windows::io::AsRawHandle;
  use windows_sys::Win32::Foundation::ERROR_NO_MORE_FILES;
  use windows_sys::Win32::Storage::FileSystem::{FileFullDirectoryInfo, GetFileInformationByHandleEx};
  // FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES | SYNCHRONIZE, and the flag that opens folders.
  let folder = std::fs::OpenOptions::new().access_mode(0x10_0081).share_mode(7).custom_flags(0x0200_0000).open(path).ok()?;
  let date = stamp(folder.metadata());
  if known.is_some_and(|known| known != 0 && known == date) {
    return Some((date, None));
  }
  thread_local!(static BUFFER: std::cell::RefCell<Vec<u64>> = std::cell::RefCell::new(vec![0; 8 * 1024]));
  BUFFER.with_borrow_mut(|buffer| {
    let mut list = Vec::new();
    loop {
      // SAFETY: the buffer's real length is passed, and it is aligned for the records in it.
      let ok = unsafe { GetFileInformationByHandleEx(folder.as_raw_handle(), FileFullDirectoryInfo, buffer.as_mut_ptr().cast(), size_of_val(buffer.as_slice()) as u32) };
      if ok == 0 {
        let end = std::io::Error::last_os_error().raw_os_error() == Some(ERROR_NO_MORE_FILES as i32);
        return end.then_some((date, Some(list)));
      }
      // SAFETY: any u64 is eight valid bytes.
      let bytes = unsafe { std::slice::from_raw_parts(buffer.as_ptr().cast::<u8>(), size_of_val(buffer.as_slice())) };
      let number = |at: usize| u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]);
      let mut at = 0;
      loop {
        // FILE_FULL_DIR_INFO: next, index, six 8 byte numbers, attributes, name length, tag, name.
        let (next, attributes, length, tag) = (number(at) as usize, number(at + 56), number(at + 60) as usize, number(at + 64));
        let units: Vec<u16> = bytes.get(at + 68..at + 68 + length)?.chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).collect();
        list.extend(found(&units, attributes, tag));
        if next == 0 {
          break;
        }
        at += next;
      }
    }
  })
}

#[cfg(windows)]
fn found(name: &[u16], attributes: u32, tag: u32) -> Option<Found> {
  const DOT: u16 = b'.' as u16;
  let name = String::from_utf16(name).ok().filter(|_| name != [DOT] && name != [DOT, DOT])?;
  // A link or a mounted folder leads elsewhere and is not entered; an online file's mark
  // (also a reparse point) does not make a folder a link.
  let link = attributes & 0x400 != 0 && tag & 0x2000_0000 != 0;
  let folder = attributes & 0x10 != 0 && !link;
  // A folder whose content is only online would be downloaded by reading it.
  if folder && attributes & 0x0004_0000 != 0 {
    return None;
  }
  let hidden = attributes & 0x2 != 0;
  Some(Found { flags: if folder { DIR } else { 0 } | if hidden { HIDDEN } else { 0 }, name })
}
