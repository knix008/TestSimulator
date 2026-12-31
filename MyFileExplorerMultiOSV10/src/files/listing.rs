//! Reading one folder: its entries, in order, with what the page needs to draw them.

use super::names::{fold, natural_cmp, split_ext};
use super::{fail, from_io, Outcome};
use serde::Serialize;
use std::cmp::Ordering;
use std::fs::Metadata;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
  pub name: String,
  pub path: String,
  pub dir: bool,
  pub link: bool,
  pub hidden: bool,
  /// What the icon shows: folder, image, video, audio, text, code, archive, ...
  pub kind: &'static str,
  /// Lower case, without the dot.
  pub ext: String,
  pub size: u64,
  /// Milliseconds since 1970, or 0 when the system does not say.
  pub modified: u64,
  #[serde(skip)]
  key: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Crumb {
  pub name: String,
  pub path: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Listing {
  pub path: String,
  pub parent: Option<String>,
  pub crumbs: Vec<Crumb>,
  pub entries: Vec<Entry>,
  /// Entries left out because they are hidden.
  pub concealed: usize,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum SortKey {
  #[default]
  Name,
  Size,
  Kind,
  Modified,
}

pub fn sort_key(name: &str) -> SortKey {
  match name {
    "size" => SortKey::Size,
    "kind" => SortKey::Kind,
    "modified" => SortKey::Modified,
    _ => SortKey::Name,
  }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct ListOptions {
  pub hidden: bool,
  pub sort: SortKey,
  pub descending: bool,
  pub folders_first: bool,
}

pub fn list(path: &Path, options: &ListOptions) -> Outcome<Listing> {
  if !path.is_absolute() {
    return Err(fail("notFound", path));
  }
  let reader = std::fs::read_dir(path).map_err(|e| {
    // Windows calls opening a file as a folder "the directory name is invalid".
    if path.is_file() { fail("notFolder", path) } else { from_io(&e, path) }
  })?;
  let mut concealed = 0;
  let mut entries = Vec::new();
  for item in reader.flatten() {
    let Some(entry) = read_entry(&item.path(), item.metadata().ok()) else { continue };
    if entry.hidden && !options.hidden {
      concealed += 1;
      continue;
    }
    entries.push(entry);
  }
  sort(&mut entries, options);
  Ok(Listing {
    path: text(path),
    parent: path.parent().map(text),
    crumbs: crumbs(path),
    entries,
    concealed,
  })
}

/// `meta` is the entry's own metadata: a link is looked through here, not before.
pub fn read_entry(path: &Path, meta: Option<Metadata>) -> Option<Entry> {
  let name = path.file_name()?.to_string_lossy().into_owned();
  let link = meta.as_ref().is_some_and(|m| m.file_type().is_symlink());
  let hidden = is_hidden(&name, meta.as_ref());
  let meta = if link { std::fs::metadata(path).ok().or(meta) } else { meta };
  let dir = meta.as_ref().is_some_and(Metadata::is_dir);
  let ext = if dir { String::new() } else { split_ext(&name).1.trim_start_matches('.').to_lowercase() };
  Some(Entry {
    path: text(path),
    dir,
    link,
    hidden,
    kind: if dir { "folder" } else { kind_of(&ext) },
    size: meta.as_ref().filter(|_| !dir).map_or(0, Metadata::len),
    modified: meta.as_ref().and_then(|m| m.modified().ok()).map_or(0, millis),
    key: fold(&name),
    ext,
    name,
  })
}

pub fn sort(entries: &mut [Entry], options: &ListOptions) {
  entries.sort_by(|a, b| {
    if options.folders_first && a.dir != b.dir {
      return b.dir.cmp(&a.dir);
    }
    let by_key = match options.sort {
      SortKey::Name => Ordering::Equal,
      SortKey::Size => a.size.cmp(&b.size),
      SortKey::Kind => a.ext.cmp(&b.ext),
      SortKey::Modified => a.modified.cmp(&b.modified),
    };
    let order = by_key.then_with(|| natural_cmp(&a.key, &b.key)).then_with(|| a.name.cmp(&b.name));
    if options.descending { order.reverse() } else { order }
  });
}

pub fn text(path: &Path) -> String {
  path.to_string_lossy().into_owned()
}

pub fn millis(time: SystemTime) -> u64 {
  time.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Every folder from the root down to this one.
pub fn crumbs(path: &Path) -> Vec<Crumb> {
  let mut list: Vec<Crumb> = path
    .ancestors()
    .filter(|part| !part.as_os_str().is_empty())
    .map(|part| Crumb { name: part.file_name().map_or_else(|| root_name(part), |n| n.to_string_lossy().into_owned()), path: text(part) })
    .collect();
  list.reverse();
  list
}

fn root_name(root: &Path) -> String {
  let name = text(root);
  let short = name.trim_end_matches(['\\', '/']);
  if short.is_empty() { name } else { short.to_string() }
}

/// What the reader typed in the address bar, as an absolute path without "." and "..".
pub fn resolve(input: &str, base: &Path, home: Option<&Path>) -> PathBuf {
  let input = input.trim().trim_matches('"');
  let mut path = PathBuf::from(expand_env(input));
  if let (Ok(rest), Some(home)) = (path.strip_prefix("~"), home) {
    path = home.join(rest);
  }
  // "C:" alone means the drive's own current folder to Windows; people mean its root.
  if cfg!(windows) && input.len() == 2 && input.ends_with(':') {
    path = PathBuf::from(format!("{input}\\"));
  }
  let mut out = PathBuf::new();
  for part in base.join(path).components() {
    match part {
      Component::CurDir => {}
      Component::ParentDir => {
        out.pop();
      }
      other => out.push(other),
    }
  }
  out
}

/// %NAME% on Windows, $NAME elsewhere, at the start of the path only.
fn expand_env(input: &str) -> String {
  let (name, rest) = if cfg!(windows) {
    match input.strip_prefix('%').and_then(|s| s.split_once('%')) {
      Some(pair) => pair,
      None => return input.to_string(),
    }
  } else {
    match input.strip_prefix('$') {
      Some(s) => s.split_at(s.find('/').unwrap_or(s.len())),
      None => return input.to_string(),
    }
  };
  std::env::var(name).map(|value| value + rest).unwrap_or_else(|_| input.to_string())
}

#[cfg(windows)]
pub fn is_hidden(_name: &str, meta: Option<&Metadata>) -> bool {
  use std::os::windows::fs::MetadataExt;
  meta.is_some_and(|m| m.file_attributes() & 0x2 != 0)
}

#[cfg(target_os = "macos")]
pub fn is_hidden(name: &str, meta: Option<&Metadata>) -> bool {
  use std::os::macos::fs::MetadataExt;
  name.starts_with('.') || meta.is_some_and(|m| m.st_flags() & 0x8000 != 0)
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn is_hidden(name: &str, _meta: Option<&Metadata>) -> bool {
  name.starts_with('.')
}

pub fn kind_of(ext: &str) -> &'static str {
  match ext {
    "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" | "ico" | "tif" | "tiff" | "heic" | "heif" | "avif" | "psd" | "raw" | "cr2" | "nef" | "arw" | "dng" => "image",
    "mp4" | "mkv" | "avi" | "mov" | "wmv" | "webm" | "m4v" | "flv" | "mpg" | "mpeg" | "ts" | "m2ts" => "video",
    "mp3" | "wav" | "flac" | "ogg" | "m4a" | "aac" | "wma" | "opus" | "mid" | "midi" => "audio",
    "zip" | "7z" | "rar" | "tar" | "gz" | "bz2" | "xz" | "zst" | "tgz" | "iso" | "cab" | "alz" | "egg" => "archive",
    "pdf" => "pdf",
    "doc" | "docx" | "odt" | "rtf" | "hwp" | "hwpx" => "document",
    "xls" | "xlsx" | "ods" | "csv" | "tsv" => "sheet",
    "ppt" | "pptx" | "odp" => "slides",
    "txt" | "md" | "log" | "ini" | "cfg" | "conf" | "nfo" => "text",
    "rs" | "js" | "mjs" | "cjs" | "tsx" | "jsx" | "py" | "c" | "h" | "cpp" | "hpp" | "cs" | "java" | "kt" | "go" | "rb" | "php" | "swift" | "html" | "htm" | "css" | "scss" | "json" | "toml" | "yaml" | "yml" | "xml" | "sql" | "lua" | "vue" => "code",
    "exe" | "msi" | "appimage" | "app" | "deb" | "rpm" | "dmg" | "pkg" | "apk" => "program",
    "sh" | "bat" | "cmd" | "ps1" | "com" => "script",
    "ttf" | "otf" | "woff" | "woff2" | "ttc" => "font",
    "lnk" | "url" | "desktop" | "webloc" => "shortcut",
    _ => "file",
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::fs;

  fn names(listing: &Listing) -> Vec<&str> {
    listing.entries.iter().map(|e| e.name.as_str()).collect()
  }

  fn sample() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir(dir.path().join("zoo")).unwrap();
    fs::write(dir.path().join("b10.txt"), "1").unwrap();
    fs::write(dir.path().join("B2.md"), "333").unwrap();
    fs::write(dir.path().join("a.png"), "22").unwrap();
    dir
  }

  #[test]
  fn folders_come_first_and_names_are_natural() {
    let dir = sample();
    let options = ListOptions { folders_first: true, ..Default::default() };
    let listing = list(dir.path(), &options).unwrap();
    assert_eq!(names(&listing), ["zoo", "a.png", "B2.md", "b10.txt"]);
    assert_eq!(listing.entries[0].kind, "folder");
    assert_eq!((listing.entries[1].kind, listing.entries[1].size), ("image", 2));
    assert!(listing.entries[1].modified > 1_600_000_000_000);
    let down = list(dir.path(), &ListOptions { descending: true, ..options }).unwrap();
    assert_eq!(names(&down), ["zoo", "b10.txt", "B2.md", "a.png"]);
    let mixed = list(dir.path(), &ListOptions::default()).unwrap();
    assert_eq!(names(&mixed), ["a.png", "B2.md", "b10.txt", "zoo"]);
  }

  #[test]
  fn each_column_sorts() {
    let dir = sample();
    let by = |sort| list(dir.path(), &ListOptions { sort, folders_first: true, ..Default::default() }).unwrap();
    assert_eq!(names(&by(SortKey::Size)), ["zoo", "b10.txt", "a.png", "B2.md"]);
    assert_eq!(names(&by(SortKey::Kind)), ["zoo", "B2.md", "a.png", "b10.txt"]);
    let old = filetime::FileTime::from_unix_time(1_000_000, 0);
    filetime::set_file_mtime(dir.path().join("b10.txt"), old).unwrap();
    assert_eq!(names(&by(SortKey::Modified))[1], "b10.txt");
  }

  #[test]
  fn hidden_entries_are_counted_not_shown() {
    let dir = sample();
    let secret = dir.path().join(".secret");
    fs::write(&secret, "").unwrap();
    #[cfg(windows)]
    assert!(std::process::Command::new("attrib").arg("+h").arg(&secret).status().unwrap().success());
    let listing = list(dir.path(), &ListOptions::default()).unwrap();
    assert_eq!((listing.entries.len(), listing.concealed), (4, 1));
    let all = list(dir.path(), &ListOptions { hidden: true, ..Default::default() }).unwrap();
    assert!(all.entries.iter().any(|e| e.name == ".secret" && e.hidden));
  }

  #[test]
  fn a_missing_folder_and_a_file_say_what_is_wrong() {
    let dir = sample();
    assert_eq!(list(&dir.path().join("nope"), &ListOptions::default()).unwrap_err().code, "notFound");
    assert_eq!(list(&dir.path().join("a.png"), &ListOptions::default()).unwrap_err().code, "notFolder");
    assert_eq!(list(Path::new("relative"), &ListOptions::default()).unwrap_err().code, "notFound");
  }

  #[test]
  fn typed_addresses_become_absolute() {
    let home = if cfg!(windows) { Path::new("C:\\Users\\me") } else { Path::new("/home/me") };
    let base = home.join("docs");
    assert_eq!(resolve("~", &base, Some(home)), home);
    assert_eq!(resolve("../pics/./x", &base, Some(home)), home.join("pics").join("x"));
    assert_eq!(resolve("\"sub dir\"", &base, None), base.join("sub dir"));
    #[cfg(windows)]
    {
      assert_eq!(resolve("d:", &base, None), Path::new("d:\\"));
      assert_eq!(resolve("%SystemDrive%\\x", &base, None), PathBuf::from(format!("{}\\x", std::env::var("SystemDrive").unwrap())));
      assert_eq!(resolve("C:/a/b", &base, None), Path::new("C:\\a\\b"));
    }
  }

  #[test]
  fn crumbs_start_at_the_root() {
    let path = if cfg!(windows) { Path::new("C:\\a\\b") } else { Path::new("/a/b") };
    let list = crumbs(path);
    assert_eq!(list.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), [if cfg!(windows) { "C:" } else { "/" }, "a", "b"]);
    assert_eq!(list[0].path, if cfg!(windows) { "C:\\" } else { "/" });
    assert_eq!(list[2].path, text(path));
  }
}
