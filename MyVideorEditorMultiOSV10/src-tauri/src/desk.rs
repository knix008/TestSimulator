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

/// X11 (and what runs through it): the state of the pointer and the keyboard, asked from the server.
/// A Wayland session shows a program only its own input: `supported` is false without an X server.
#[cfg(not(any(windows, target_os = "macos")))]
pub fn pressed(keys: bool) -> (u8, Vec<String>, bool) {
    use std::sync::OnceLock;
    use x11rb::{connection::Connection, protocol::xproto::ConnectionExt, rust_connection::RustConnection};
    struct Display {
        server: RustConnection,
        root: u32,
        /// The name of each key code.
        names: Vec<Option<String>>,
    }
    static DISPLAY: OnceLock<Option<Display>> = OnceLock::new();
    let display = DISPLAY.get_or_init(|| {
        let (server, screen) = x11rb::connect(None).ok()?;
        let root = server.setup().roots.get(screen)?.root;
        let (low, high) = (server.setup().min_keycode, server.setup().max_keycode);
        let map = server.get_keyboard_mapping(low, high - low + 1).ok()?.reply().ok()?;
        let mut names = vec![None; 256];
        for (i, symbols) in map.keysyms.chunks(usize::from(map.keysyms_per_keycode).max(1)).enumerate() {
            names[usize::from(low) + i] = symbols.first().and_then(|symbol| key_name(*symbol));
        }
        Some(Display { server, root, names })
    });
    let Some(display) = display else { return (0, Vec::new(), false) };
    let Some(pointer) = display.server.query_pointer(display.root).ok().and_then(|cookie| cookie.reply().ok()) else { return (0, Vec::new(), false) };
    let mask = u16::from(pointer.mask);
    // Button 1 is the left one, 2 the middle one, 3 the right one.
    let buttons = u8::from(mask & 0x100 != 0) | u8::from(mask & 0x400 != 0) << 1 | u8::from(mask & 0x200 != 0) << 2;
    let mut names: Vec<String> = Vec::new();
    if keys {
        if let Some(state) = display.server.query_keymap().ok().and_then(|cookie| cookie.reply().ok()) {
            for code in (0..256).filter(|code| state.keys[code / 8] & (1 << (code % 8)) != 0) {
                if let Some(name) = display.names[code].clone().filter(|name| !names.contains(name)) {
                    names.push(name);
                }
            }
        }
        // Ctrl, Alt and Shift come first, as people write shortcuts.
        names.sort_by_key(|name| ["Ctrl", "Alt", "Shift", "Super"].iter().position(|first| first == name).unwrap_or(9));
    }
    (buttons, names, true)
}

/// The name of an X11 key symbol, for the keys worth showing.
#[cfg_attr(any(windows, target_os = "macos"), allow(dead_code))]
fn key_name(symbol: u32) -> Option<String> {
    Some(match symbol {
        0x30..=0x39 | 0x41..=0x5A | 0x61..=0x7A => char::from(symbol as u8).to_ascii_uppercase().to_string(),
        0xFFBE..=0xFFC9 => format!("F{}", symbol - 0xFFBD),
        _ => match symbol {
            0xFFE3 | 0xFFE4 => "Ctrl",
            0xFFE9 | 0xFFEA => "Alt",
            0xFFE1 | 0xFFE2 => "Shift",
            0xFFEB | 0xFFEC => "Super",
            0xFF0D => "Enter",
            0xFF1B => "Esc",
            0x20 => "Space",
            0xFF09 => "Tab",
            0xFF08 => "Backspace",
            0xFFFF => "Delete",
            0xFF51 => "←",
            0xFF52 => "↑",
            0xFF53 => "→",
            0xFF54 => "↓",
            0xFF50 => "Home",
            0xFF57 => "End",
            0xFF55 => "PageUp",
            0xFF56 => "PageDown",
            _ => return None,
        }
        .to_string(),
    })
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
    fn keys_have_names() {
        let names: Vec<_> = [0x61, 0x35, 0xFFBE, 0xFFC9, 0xFFE4, 0xFF53, 0xFE03].into_iter().map(key_name).collect();
        assert_eq!(names.iter().map(|n| n.as_deref().unwrap_or("-")).collect::<Vec<_>>(), ["A", "5", "F1", "F12", "Ctrl", "→", "-"]);
    }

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
