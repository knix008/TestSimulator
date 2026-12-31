//! Everything that touches the disk. Nothing in here knows about windows or pages, so all of
//! it is tested with plain `cargo test`.

pub mod folder;
pub mod index;
pub mod journal;
pub mod listing;
pub mod names;
pub mod ops;
pub mod places;
pub mod search;
pub mod thumbs;
pub mod undo;
pub mod volumes;

use serde::Serialize;
use std::io;
use std::path::Path;

/// An error the page can word in its own language: `code` picks the sentence.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct FileError {
  pub code: &'static str,
  pub path: String,
  pub detail: String,
}

pub type Outcome<T> = Result<T, FileError>;

pub fn fail(code: &'static str, path: &Path) -> FileError {
  FileError { code, path: path.to_string_lossy().into_owned(), detail: String::new() }
}

pub fn from_io(error: &io::Error, path: &Path) -> FileError {
  use io::ErrorKind::*;
  let code = match error.kind() {
    NotFound => "notFound",
    PermissionDenied => "denied",
    AlreadyExists => "exists",
    StorageFull | QuotaExceeded => "noSpace",
    DirectoryNotEmpty => "notEmpty",
    NotADirectory => "notFolder",
    InvalidFilename => "badName",
    ResourceBusy | ExecutableFileBusy => "busy",
    ReadOnlyFilesystem => "readOnly",
    // Sharing and lock violations: another program has the file open.
    _ if cfg!(windows) && matches!(error.raw_os_error(), Some(32 | 33)) => "busy",
    // The disk is not ready, or went away while it was being read.
    _ if cfg!(windows) && matches!(error.raw_os_error(), Some(21 | 55 | 433 | 1167)) => "gone",
    _ => "other",
  };
  FileError { code, path: path.to_string_lossy().into_owned(), detail: error.to_string() }
}
