//! What changed on an NTFS disk while the program was not running, from the disk's own change
//! journal. Reading it takes a moment where asking every folder for its date takes minutes.
//! No administrator rights are needed. The journal has a limited size: when it no longer goes
//! back far enough, or the disk keeps none, the answer is None and the folders are asked.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

/// A moment in one journal.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Moment {
  pub journal: u64,
  pub at: u64,
}

#[cfg(not(windows))]
pub fn now(_root: &Path) -> Option<Moment> {
  None
}

#[cfg(not(windows))]
pub fn changed_since(_root: &Path, _since: Moment) -> Option<HashSet<PathBuf>> {
  None
}

#[cfg(windows)]
pub use ntfs::{changed_since, now};

#[cfg(windows)]
mod ntfs {
  use super::*;
  use std::fs::File;
  use std::os::windows::fs::OpenOptionsExt;
  use std::os::windows::io::{AsRawHandle, FromRawHandle};
  use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
  use windows_sys::Win32::Storage::FileSystem::{ExtendedFileIdType, FileIdType, GetFinalPathNameByHandleW, OpenFileById, FILE_ID_DESCRIPTOR};
  use windows_sys::Win32::System::Ioctl::{
    FSCTL_QUERY_USN_JOURNAL, FSCTL_READ_UNPRIVILEGED_USN_JOURNAL, READ_USN_JOURNAL_DATA_V1, USN_JOURNAL_DATA_V0, USN_REASON_FILE_CREATE, USN_REASON_FILE_DELETE,
    USN_REASON_HARD_LINK_CHANGE, USN_REASON_RENAME_NEW_NAME, USN_REASON_RENAME_OLD_NAME,
  };
  use windows_sys::Win32::System::IO::DeviceIoControl;

  const READ_ATTRIBUTES: u32 = 0x80;
  const FOLDERS_TOO: u32 = 0x0200_0000; // FILE_FLAG_BACKUP_SEMANTICS

  fn open(root: &Path) -> Option<File> {
    // The journal belongs to the whole disk, whichever folder of it is indexed.
    let top: PathBuf = root.components().take(2).collect();
    std::fs::OpenOptions::new().access_mode(READ_ATTRIBUTES).share_mode(7).custom_flags(FOLDERS_TOO).open(top).ok()
  }

  /// One system call: `input` and `output` are plain data whose real sizes are passed along.
  fn control<I, O>(disk: &File, code: u32, input: Option<&I>, output: &mut [O]) -> Option<usize> {
    let mut size = 0u32;
    let (from, length) = input.map_or((std::ptr::null(), 0), |i| (std::ptr::from_ref(i).cast(), size_of::<I>() as u32));
    // SAFETY: both buffers outlive the call and are at least as long as said.
    let ok = unsafe { DeviceIoControl(disk.as_raw_handle(), code, from, length, output.as_mut_ptr().cast(), size_of_val(output) as u32, &mut size, std::ptr::null_mut()) };
    (ok != 0).then_some(size as usize)
  }

  fn state(disk: &File) -> Option<USN_JOURNAL_DATA_V0> {
    let mut data = [USN_JOURNAL_DATA_V0::default()];
    control::<(), _>(disk, FSCTL_QUERY_USN_JOURNAL, None, &mut data)?;
    Some(data[0])
  }

  pub fn now(root: &Path) -> Option<Moment> {
    let state = state(&open(root)?)?;
    Some(Moment { journal: state.UsnJournalID, at: state.NextUsn as u64 })
  }

  /// The folders in which something was added, removed or renamed since.
  pub fn changed_since(root: &Path, since: Moment) -> Option<HashSet<PathBuf>> {
    let disk = open(root)?;
    let state = state(&disk)?;
    if since.journal != state.UsnJournalID || (since.at as i64) < state.FirstUsn || since.at as i64 > state.NextUsn {
      return None;
    }
    let mut ask = READ_USN_JOURNAL_DATA_V1 {
      StartUsn: since.at as i64,
      ReasonMask: USN_REASON_FILE_CREATE | USN_REASON_FILE_DELETE | USN_REASON_RENAME_OLD_NAME | USN_REASON_RENAME_NEW_NAME | USN_REASON_HARD_LINK_CHANGE,
      UsnJournalID: state.UsnJournalID,
      MinMajorVersion: 2,
      MaxMajorVersion: 3,
      ..Default::default()
    };
    let mut parents: HashSet<(u16, u128)> = HashSet::new();
    let mut buffer = vec![0u64; 32 * 1024];
    while ask.StartUsn < state.NextUsn {
      let size = control(&disk, FSCTL_READ_UNPRIVILEGED_USN_JOURNAL, Some(&ask), &mut buffer)?;
      // SAFETY: any u64 is eight valid bytes, and `size` is what the system filled in.
      let bytes = unsafe { std::slice::from_raw_parts(buffer.as_ptr().cast::<u8>(), size.min(size_of_val(buffer.as_slice()))) };
      let next = i64::from_le_bytes(bytes.get(..8)?.try_into().ok()?);
      if next <= ask.StartUsn {
        break;
      }
      ask.StartUsn = next;
      let mut at = 8;
      while let Some(record) = bytes.get(at..) {
        let Some(length) = record.get(..4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize).filter(|length| *length >= 40) else { break };
        // Version 2 has 8 byte file numbers, version 3 has 16; the parent's is the second.
        match record.get(4) {
          Some(2) => drop(parents.insert((2, u64::from_le_bytes(record.get(16..24)?.try_into().ok()?) as u128))),
          Some(3) => drop(parents.insert((3, u128::from_le_bytes(record.get(24..40)?.try_into().ok()?)))),
          _ => return None,
        }
        at += length;
      }
    }
    let parents: Vec<_> = parents.into_iter().collect();
    let part = parents.len().div_ceil(8).max(1);
    Some(std::thread::scope(|scope| {
      let running: Vec<_> = parents.chunks(part).map(|part| (part, &disk)).map(|(part, disk)| scope.spawn(move || part.iter().filter_map(|(version, id)| path_of(disk, *version, *id)).collect::<Vec<_>>())).collect();
      running.into_iter().flat_map(|thread| thread.join().unwrap_or_default()).filter(|path| path.starts_with(root)).collect()
    }))
  }

  /// None for a folder that is gone: that is recorded in its own parent.
  fn path_of(disk: &File, version: u16, id: u128) -> Option<PathBuf> {
    let mut wanted = FILE_ID_DESCRIPTOR { dwSize: size_of::<FILE_ID_DESCRIPTOR>() as u32, Type: if version == 2 { FileIdType } else { ExtendedFileIdType }, ..Default::default() };
    if version == 2 {
      wanted.Anonymous.FileId = id as i64;
    } else {
      wanted.Anonymous.ExtendedFileId.Identifier = id.to_le_bytes();
    }
    // SAFETY: the descriptor outlives the call; a valid handle is owned by `File` from here on.
    let folder = unsafe {
      let handle = OpenFileById(disk.as_raw_handle(), &wanted, READ_ATTRIBUTES, 7, std::ptr::null(), FOLDERS_TOO);
      if handle == INVALID_HANDLE_VALUE {
        return None;
      }
      File::from_raw_handle(handle)
    };
    let mut name = vec![0u16; 1024];
    loop {
      // SAFETY: the buffer's real length is passed.
      let length = unsafe { GetFinalPathNameByHandleW(folder.as_raw_handle(), name.as_mut_ptr(), name.len() as u32, 0) } as usize;
      if length == 0 {
        return None;
      }
      if length < name.len() {
        let text = String::from_utf16(&name[..length]).ok()?;
        return Some(text.strip_prefix(r"\\?\").unwrap_or(&text).into());
      }
      name.resize(length + 1, 0);
    }
  }

  #[cfg(test)]
  mod tests {
    use super::*;

    #[test]
    fn the_journal_names_the_folders_that_changed() {
      let dir = tempfile::tempdir().unwrap();
      let root = std::fs::canonicalize(dir.path()).unwrap().to_string_lossy().trim_start_matches(r"\\?\").to_string();
      let root = Path::new(&root);
      std::fs::create_dir_all(root.join("a/b")).unwrap();
      let Some(before) = now(root) else { return }; // the disk keeps no journal
      assert_eq!(changed_since(root, before), Some(HashSet::new()));
      std::fs::write(root.join("a/b/new.txt"), "").unwrap();
      std::fs::rename(root.join("a/b/new.txt"), root.join("a/moved.txt")).unwrap();
      assert_eq!(changed_since(root, before), Some(HashSet::from([root.join("a/b"), root.join("a")])));
      assert_eq!(changed_since(root, Moment { journal: before.journal ^ 1, ..before }), None);
      assert_eq!(changed_since(root, Moment { at: 0, ..before }), None, "older than the journal");
    }
  }
}
