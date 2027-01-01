//! "Open in: a tab of the running window" (Settings → Files). A document opened from the file manager
//! starts the program again; that new process then gives its files to a window that already runs and
//! ends. The running window listens on the loopback address only; where, and a random word the sender
//! must know, are in `open-in.json` in the app's config folder (`MYOMNIDOCS_CONFIG_DIR` keeps tests
//! apart). Without that file, or when nobody answers, the new process opens a window of its own.
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Emitter, Manager};

const FILE_NAME: &str = "open-in.json";
/// This argument asks for a window of its own, whatever the setting says.
pub const OWN_WINDOW: &str = "--own-window";
const PATIENCE: Duration = Duration::from_millis(1500);

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
struct Address {
    pid: u32,
    port: u16,
    word: String,
}

#[derive(Serialize, Deserialize)]
struct Message {
    word: String,
    paths: Vec<PathBuf>,
}

/// Where this process listens, once it does.
static MINE: Mutex<Option<Address>> = Mutex::new(None);

fn file_beside(state: &Path) -> PathBuf {
    state.with_file_name(FILE_NAME)
}

fn read(file: &Path) -> Option<Address> {
    serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()
}

fn write(file: &Path, address: &Address) {
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(file, serde_json::to_vec(address).unwrap_or_default());
}

/// Gives `paths` to the window that runs. → whether it took them
fn give(file: &Path, paths: &[PathBuf]) -> bool {
    let Some(to) = read(file) else { return false };
    let Ok(mut stream) = TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, to.port)), PATIENCE) else { return false };
    let _ = stream.set_read_timeout(Some(PATIENCE));
    let _ = stream.set_write_timeout(Some(PATIENCE));
    allow_front(to.pid);
    let paths = paths.iter().map(|p| std::path::absolute(p).unwrap_or_else(|_| p.clone())).collect();
    let Ok(mut line) = serde_json::to_string(&Message { word: to.word, paths }) else { return false };
    line.push('\n');
    if stream.write_all(line.as_bytes()).is_err() {
        return false;
    }
    let mut answer = String::new();
    BufReader::new(stream).read_line(&mut answer).is_ok() && answer.trim() == "taken"
}

/// At the start: the files of this process go to the window that runs, if that is the setting.
pub fn handed_over(state: Option<&Path>, files: &[PathBuf]) -> bool {
    if files.is_empty() || std::env::args().any(|a| a == OWN_WINDOW) {
        return false;
    }
    state.is_some_and(|state| give(&file_beside(state), files))
}

/// One sender: its files when it knows the word.
fn hear(stream: TcpStream, word: &str) -> Option<Vec<PathBuf>> {
    let _ = stream.set_read_timeout(Some(PATIENCE));
    let mut line = String::new();
    let mut reader = BufReader::new(std::io::Read::take(&stream, 1 << 20));
    reader.read_line(&mut line).ok()?;
    let message: Message = serde_json::from_str(&line).ok()?;
    if message.word != word {
        return None;
    }
    let files: Vec<PathBuf> = message.paths.into_iter().filter(|p| crate::files::is_document_file(p) && p.is_file()).collect();
    (&stream).write_all(b"taken\n").ok()?;
    Some(files)
}

fn listen(app: tauri::AppHandle) -> Option<Address> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).ok()?;
    let mut random = [0u8; 16];
    getrandom::getrandom(&mut random).ok()?;
    let address = Address { pid: std::process::id(), port: listener.local_addr().ok()?.port(), word: random.iter().map(|b| format!("{b:02x}")).collect() };
    let word = address.word.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let Some(files) = hear(stream, &word) else { continue };
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let _ = app.emit_to("main", "open-files", files);
        }
    });
    Some(address)
}

/// The setting, told by the main window at its start and at each change: own = a window of its own.
#[tauri::command]
pub async fn set_open_in(app: tauri::AppHandle, own: bool) {
    let Some(file) = crate::window_state::state_file(&app).map(|s| file_beside(&s)) else { return };
    if own {
        // The setting is the same for every window: whoever is named there is no longer asked.
        let _ = std::fs::remove_file(&file);
        return;
    }
    let mut mine = MINE.lock().unwrap_or_else(|p| p.into_inner());
    if mine.is_none() {
        *mine = listen(app.clone());
    }
    if let Some(address) = mine.as_ref() {
        write(&file, address);
    }
}

/// The window used last takes the files.
pub fn focused(app: &tauri::AppHandle) {
    let Ok(mine) = MINE.lock() else { return };
    let (Some(address), Some(file)) = (mine.as_ref(), crate::window_state::state_file(app).map(|s| file_beside(&s))) else { return };
    // No file: the setting was changed in another window.
    if read(&file).is_some_and(|now| now != *address) {
        write(&file, address);
    }
}

#[cfg(windows)]
fn allow_front(pid: u32) {
    // SAFETY: no pointers; a wrong id only makes the call fail.
    let _ = unsafe { windows::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow(pid) };
}
#[cfg(not(windows))]
fn allow_front(_pid: u32) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_go_to_the_window_that_runs_and_only_with_its_word() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(FILE_NAME);
        let plan = dir.path().join("plan.docx");
        std::fs::write(&plan, "x").unwrap();
        assert!(!give(&file, std::slice::from_ref(&plan)), "nobody is named");

        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let mut address = Address { pid: std::process::id(), port: listener.local_addr().unwrap().port(), word: "right".into() };
        let heard = std::thread::spawn(move || {
            let mut out = Vec::new();
            for stream in listener.incoming().flatten().take(2) {
                out.push(hear(stream, "right"));
            }
            out
        });
        write(&file, &address);
        assert!(give(&file, &[plan.clone(), dir.path().join("gone.docx")]));
        address.word = "wrong".into();
        write(&file, &address);
        assert!(!give(&file, std::slice::from_ref(&plan)));
        assert_eq!(heard.join().unwrap(), vec![Some(vec![plan.clone()]), None]);
        assert!(!give(&file, &[plan]), "the window is gone");
    }
}
