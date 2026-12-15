//! What the recorder and the gallery need from the desktop: where the pointer is and what is pressed
//! (only asked for while the user records with "show clicks" or "show keys" on), the screens, and the
//! media files of a folder.
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Default, Serialize)]
pub struct Input {
    pub x: f64,
    pub y: f64,
    /// Left, right, middle: 1, 2, 4.
    pub buttons: u8,
    /// Names of the keys held down.
    pub keys: Vec<String>,
    /// Clicks and keys can be seen on this system.
    pub supported: bool,
}

#[cfg(windows)]
pub fn pressed(keys: bool) -> (u8, Vec<String>, bool) {
    use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
    // The low bit: pressed since the last call (a quick tap between two calls).
    let down = |code: i32| unsafe { GetAsyncKeyState(code) } as u16 & 0x8001 != 0;
    let buttons = [(1, 1u8), (2, 2), (4, 4)].iter().filter(|(code, _)| down(*code)).map(|(_, bit)| bit).sum();
    if !keys {
        return (buttons, Vec::new(), true);
    }
    const NAMED: &[(i32, &str)] = &[
        (0x11, "Ctrl"), (0x12, "Alt"), (0x10, "Shift"), (0x5B, "Win"), (0x0D, "Enter"), (0x1B, "Esc"), (0x20, "Space"), (0x09, "Tab"), (0x08, "Backspace"), (0x2E, "Delete"),
        (0x25, "←"), (0x26, "↑"), (0x27, "→"), (0x28, "↓"), (0x24, "Home"), (0x23, "End"), (0x21, "PageUp"), (0x22, "PageDown"),
    ];
    let mut names: Vec<String> = NAMED.iter().filter(|(code, _)| down(*code)).map(|(_, name)| name.to_string()).collect();
    names.extend((0x30..=0x39).chain(0x41..=0x5A).filter(|code| down(*code)).map(|code| char::from(code as u8).to_string()));
    names.extend((1..=12).filter(|n| down(0x6F + n)).map(|n| format!("F{n}")));
    (buttons, names, true)
}

#[cfg(target_os = "macos")]
pub fn pressed(keys: bool) -> (u8, Vec<String>, bool) {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceButtonState(state: i32, button: u32) -> bool;
        fn CGEventSourceKeyState(state: i32, key: u16) -> bool;
    }
    const SESSION: i32 = 0;
    let buttons = [(0u32, 1u8), (1, 2), (2, 4)].iter().filter(|(b, _)| unsafe { CGEventSourceButtonState(SESSION, *b) }).map(|(_, bit)| bit).sum();
    const NAMES: &[(u16, &str)] = &[
        (59, "Ctrl"), (58, "Option"), (56, "Shift"), (55, "Cmd"), (36, "Enter"), (53, "Esc"), (49, "Space"), (48, "Tab"), (51, "Delete"), (123, "←"), (126, "↑"), (124, "→"), (125, "↓"),
        (0, "A"), (11, "B"), (8, "C"), (2, "D"), (14, "E"), (3, "F"), (5, "G"), (4, "H"), (34, "I"), (38, "J"), (40, "K"), (37, "L"), (46, "M"), (45, "N"), (31, "O"), (35, "P"), (12, "Q"),
        (15, "R"), (1, "S"), (17, "T"), (32, "U"), (9, "V"), (13, "W"), (7, "X"), (16, "Y"), (6, "Z"), (29, "0"), (18, "1"), (19, "2"), (20, "3"), (21, "4"), (23, "5"), (22, "6"), (26, "7"),
        (28, "8"), (25, "9"),
    ];
    let names = if keys { NAMES.iter().filter(|(code, _)| unsafe { CGEventSourceKeyState(SESSION, *code) }).map(|(_, n)| n.to_string()).collect() } else { Vec::new() };
    (buttons, names, true)
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn pressed(_keys: bool) -> (u8, Vec<String>, bool) {
    (0, Vec::new(), false)
}

#[derive(Clone, Debug, Serialize)]
pub struct Screen {
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
    pub primary: bool,
}

// ───────────────────────── media folders

#[derive(Clone, Debug, Serialize)]
pub struct FoundFile {
    pub path: PathBuf,
    pub name: String,
    pub size: u64,
    /// Milliseconds since 1970.
    pub modified: u64,
}

/// The bytes of a file, or of everything in a folder (links are not followed).
pub fn size_of(path: &Path) -> u64 {
    let Ok(meta) = path.symlink_metadata() else { return 0 };
    if meta.is_dir() {
        return std::fs::read_dir(path).map(|list| list.flatten().map(|e| size_of(&e.path())).sum()).unwrap_or(0);
    }
    meta.len()
}

/// Files with one of `extensions` in the folders (hidden ones left out), at most `limit`.
pub fn scan(dirs: &[PathBuf], extensions: &[String], recursive: bool, limit: usize) -> Vec<FoundFile> {
    let mut out = Vec::new();
    let mut todo: Vec<(PathBuf, usize)> = dirs.iter().rev().map(|d| (d.clone(), 0)).collect();
    while let Some((dir, depth)) = todo.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            // file_type() does not follow links: a link back to a parent folder cannot loop.
            let Ok(kind) = entry.file_type() else { continue };
            if name.starts_with('.') || name.starts_with('$') {
                continue;
            }
            if kind.is_dir() {
                if recursive && depth < 12 {
                    todo.push((path, depth + 1));
                }
                continue;
            }
            let extension = Path::new(&name).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
            if !extensions.contains(&extension) {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
            let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
            out.push(FoundFile { path, name, size: meta.len(), modified });
            if out.len() >= limit {
                return out;
            }
        }
    }
    out
}

/// `dir/name.ext`, or with a number when the file is there already (batch results never overwrite).
pub fn free_name(dir: &Path, name: &str) -> PathBuf {
    crate::media::unique_path(dir, &crate::media::safe_file_name(name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folders_are_scanned() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("sub/deeper")).unwrap();
        for name in ["a.JPG", "b.txt", ".hidden.jpg", "sub/c.mp4", "sub/deeper/d.png"] {
            std::fs::write(dir.path().join(name), b"x").unwrap();
        }
        let extensions: Vec<String> = ["jpg", "mp4", "png"].map(String::from).into();
        let names = |recursive| {
            let mut n: Vec<String> = scan(&[dir.path().into()], &extensions, recursive, 100).into_iter().map(|f| f.name).collect();
            n.sort();
            n
        };
        assert_eq!(names(true), ["a.JPG", "c.mp4", "d.png"]);
        assert_eq!(names(false), ["a.JPG"]);
        assert_eq!(scan(&[dir.path().into()], &extensions, true, 2).len(), 2);
    }
}
