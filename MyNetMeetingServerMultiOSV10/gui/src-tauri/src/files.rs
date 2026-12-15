//! What the server program keeps for its window on disk (its own data, as JSON in the settings
//! folder), and opening files and folders with the system. The server's own data (settings,
//! certificate, recordings, history) is in its data folder (mymeet_server::config::default_data_dir).

use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub fn config_dir() -> PathBuf {
    std::env::var_os("MYMEET_CONFIG_DIR").map(PathBuf::from).unwrap_or_else(|| dirs::config_dir().unwrap_or_else(std::env::temp_dir).join("MyNetMeetingServer"))
}

/// Opens a file or folder with the system (or shows a file in its folder).
pub fn open_path(path: &str, reveal: bool) -> Result<(), String> {
    let p = Path::new(path);
    if !p.exists() {
        return Err("files.gone".into());
    }
    #[cfg(windows)]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let mut c = std::process::Command::new("explorer");
        if reveal {
            c.raw_arg(format!("/select,\"{}\"", path));
        } else {
            c.arg(path);
        }
        c.creation_flags(0x0800_0000);
        c
    };
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = std::process::Command::new("open");
        if reveal {
            c.arg("-R");
        }
        c.arg(path);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(if reveal { p.parent().unwrap_or(p) } else { p });
        c
    };
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

// ───────── the app's own data

static DATA_LOCK: Mutex<()> = Mutex::new(());

fn data_path() -> PathBuf {
    config_dir().join("data.json")
}

fn read_all() -> serde_json::Map<String, Value> {
    std::fs::read_to_string(data_path()).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v.as_object().cloned()).unwrap_or_default()
}

pub fn data_get(key: &str) -> Value {
    let _g = DATA_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    read_all().get(key).cloned().unwrap_or(Value::Null)
}

pub fn data_all() -> Value {
    let _g = DATA_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    Value::Object(read_all())
}

/// Stores one key; written to a temporary file first, so a crash never leaves half a file.
pub fn data_set(key: &str, value: Value) -> Result<(), String> {
    let _g = DATA_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let mut all = read_all();
    if value.is_null() {
        all.remove(key);
    } else {
        all.insert(key.to_string(), value);
    }
    let dir = config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let tmp = dir.join("data.json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(&Value::Object(all)).unwrap_or_default()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, data_path()).map_err(|e| e.to_string())
}
