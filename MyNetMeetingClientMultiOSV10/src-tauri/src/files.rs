//! Everything the app keeps on disk: recordings (written as the page records, a folder per meeting
//! with the chat and the transcript beside the video), downloaded chat files, and the app's own data
//! (profile, servers, scheduled meetings, history) as JSON in the settings folder. Calendar files (.ics)
//! for scheduled meetings are made here too.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// Where a phone keeps the program's data, its downloads and recordings, and a folder that always works.
static FOLDERS: OnceLock<[PathBuf; 3]> = OnceLock::new();

#[cfg(mobile)]
pub fn set_folders(config: PathBuf, files: PathBuf, own: PathBuf) {
    let _ = FOLDERS.set([config, files, own]);
}

/// `files` when the system lets the program write there, else its own folder.
fn phone_files([_, files, own]: &[PathBuf; 3]) -> PathBuf {
    let dir = files.join("MyNetMeeting");
    let trial = dir.join(".trial");
    let works = std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(&trial, b"")).is_ok();
    let _ = std::fs::remove_file(&trial);
    if works { dir } else { own.clone() }
}

pub fn config_dir() -> PathBuf {
    if let Some([config, ..]) = FOLDERS.get() {
        return config.clone();
    }
    std::env::var_os("MYMEET_CONFIG_DIR").map(PathBuf::from).unwrap_or_else(|| dirs::config_dir().unwrap_or_else(std::env::temp_dir).join("MyNetMeeting"))
}

pub fn recordings_dir() -> PathBuf {
    let custom = data_get("recordingsDir").as_str().map(PathBuf::from).filter(|p| !p.as_os_str().is_empty());
    if let Some(f) = FOLDERS.get() {
        return phone_files(f).join("Recordings");
    }
    custom.unwrap_or_else(|| std::env::var_os("MYMEET_RECORDINGS_DIR").map(PathBuf::from).unwrap_or_else(|| dirs::video_dir().or_else(dirs::document_dir).unwrap_or_else(std::env::temp_dir).join("MyNetMeeting")))
}

pub fn downloads_dir() -> PathBuf {
    if let Some(f) = FOLDERS.get() {
        return phone_files(f);
    }
    std::env::var_os("MYMEET_DOWNLOADS_DIR").map(PathBuf::from).unwrap_or_else(|| dirs::download_dir().unwrap_or_else(std::env::temp_dir).join("MyNetMeeting"))
}

/// A name that is safe as a file name on every system.
pub fn safe_name(name: &str) -> String {
    let s: String = name.chars().map(|c| if "/\\:*?\"<>|".contains(c) || c.is_control() { '_' } else { c }).collect();
    let s = s.trim().trim_matches('.').chars().take(120).collect::<String>();
    if s.is_empty() {
        "file".into()
    } else {
        s
    }
}

/// `dir/name`, or `dir/name (2)` … when it exists.
pub fn unique(dir: &Path, name: &str) -> PathBuf {
    let path = dir.join(name);
    if !path.exists() {
        return path;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (name.to_string(), String::new()),
    };
    (2..).map(|i| dir.join(format!("{stem} ({i}){ext}"))).find(|p| !p.exists()).unwrap()
}

/// "2026-12-12 14-05-09" in local time when the system says the offset, else UTC.
pub fn stamp(offset_minutes: i64) -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0) + offset_minutes * 60;
    let days = secs.div_euclid(86_400) + 719_468;
    let era = days.div_euclid(146_097);
    let doe = days.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    let t = secs.rem_euclid(86_400);
    format!("{year:04}-{month:02}-{day:02} {:02}-{:02}-{:02}", t / 3600, t / 60 % 60, t % 60)
}

// ───────── recordings

struct Recording {
    file: std::fs::File,
    path: PathBuf,
    bytes: u64,
}

static RECORDINGS: Mutex<Option<HashMap<u64, Recording>>> = Mutex::new(None);
static NEXT: Mutex<u64> = Mutex::new(0);

/// Starts a recording: a new folder "<time> <title>" (or the given one) and the file in it.
pub fn record_begin(title: &str, ext: &str, offset_minutes: i64, folder: Option<String>) -> Result<Value, String> {
    let dir = match folder.filter(|f| !f.is_empty()) {
        Some(f) => PathBuf::from(f),
        None => recordings_dir().join(safe_name(&format!("{} {}", stamp(offset_minutes), title))),
    };
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let ext = if ["webm", "mp4", "ogg", "mkv"].contains(&ext) { ext } else { "webm" };
    let path = unique(&dir, &format!("recording.{ext}"));
    let file = std::fs::File::create(&path).map_err(|e| e.to_string())?;
    let mut next = NEXT.lock().unwrap();
    *next += 1;
    let id = *next;
    RECORDINGS.lock().unwrap().get_or_insert_with(HashMap::new).insert(id, Recording { file, path: path.clone(), bytes: 0 });
    Ok(json!({ "id": id, "path": path, "folder": dir }))
}

pub fn record_chunk(id: u64, bytes: &[u8]) -> Result<u64, String> {
    let mut all = RECORDINGS.lock().unwrap();
    let r = all.get_or_insert_with(HashMap::new).get_mut(&id).ok_or("record.unknown")?;
    r.file.write_all(bytes).map_err(|e| e.to_string())?;
    r.bytes += bytes.len() as u64;
    Ok(r.bytes)
}

pub fn record_end(id: u64) -> Result<Value, String> {
    let r = RECORDINGS.lock().unwrap().get_or_insert_with(HashMap::new).remove(&id).ok_or("record.unknown")?;
    r.file.sync_all().ok();
    Ok(json!({ "path": r.path, "bytes": r.bytes }))
}

/// Writes a text file beside a recording (chat, transcript, notes, attendance).
pub fn write_beside(folder: &str, name: &str, text: &str) -> Result<String, String> {
    let dir = PathBuf::from(folder);
    if !dir.starts_with(recordings_dir()) || !dir.is_dir() {
        return Err("files.outside".into());
    }
    let path = dir.join(safe_name(name));
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// The recordings: one entry per folder, with its files.
pub fn list_recordings() -> Value {
    let root = recordings_dir();
    let mut out = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&root) {
        for e in entries.flatten() {
            let path = e.path();
            if !path.is_dir() {
                continue;
            }
            let mut files = Vec::new();
            let mut total = 0u64;
            let mut newest = 0u64;
            for f in std::fs::read_dir(&path).into_iter().flatten().flatten() {
                let Ok(meta) = f.metadata() else { continue };
                if !meta.is_file() {
                    continue;
                }
                let modified = meta.modified().ok().and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
                newest = newest.max(modified);
                total += meta.len();
                files.push(json!({ "name": f.file_name().to_string_lossy(), "path": f.path(), "size": meta.len(), "modified": modified }));
            }
            files.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
            out.push(json!({ "name": e.file_name().to_string_lossy(), "path": path, "files": files, "size": total, "modified": newest }));
        }
    }
    out.sort_by(|a, b| b["modified"].as_u64().cmp(&a["modified"].as_u64()));
    json!({ "root": root, "items": out })
}

/// Only paths inside the recordings folder may be deleted or renamed from the page.
fn inside_recordings(path: &Path) -> Result<PathBuf, String> {
    let root = recordings_dir().canonicalize().map_err(|_| "files.outside".to_string())?;
    let full = path.canonicalize().map_err(|_| "files.gone".to_string())?;
    if full.starts_with(&root) && full != root {
        Ok(full)
    } else {
        Err("files.outside".into())
    }
}

pub fn delete_recording(path: &str) -> Result<(), String> {
    let full = inside_recordings(Path::new(path))?;
    if full.is_dir() {
        std::fs::remove_dir_all(full).map_err(|e| e.to_string())
    } else {
        std::fs::remove_file(full).map_err(|e| e.to_string())
    }
}

pub fn rename_recording(path: &str, name: &str) -> Result<String, String> {
    let full = inside_recordings(Path::new(path))?;
    let target = full.parent().ok_or("files.outside")?.join(safe_name(name));
    if target.exists() {
        return Err("files.exists".into());
    }
    std::fs::rename(&full, &target).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().into_owned())
}

/// Opens a file or folder with the system (or shows a file in its folder).
pub fn open_path(path: &str, reveal: bool) -> Result<(), String> {
    let p = Path::new(path);
    if !p.exists() {
        return Err("files.gone".into());
    }
    if cfg!(mobile) {
        // Programs on a phone do not open each other's files: the phone's Files shows them.
        return Err("files.onPhone".into());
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

// ───────── calendar files

fn ics_text(s: &str) -> String {
    s.replace('\\', "\\\\").replace(';', "\\;").replace(',', "\\,").replace('\n', "\\n")
}

fn ics_time(ms: u64) -> String {
    let secs = ms / 1000;
    let days = (secs / 86_400) as i64 + 719_468;
    let era = days.div_euclid(146_097);
    let doe = days.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    let t = secs % 86_400;
    format!("{year:04}{month:02}{day:02}T{:02}{:02}{:02}Z", t / 3600, t / 60 % 60, t % 60)
}

/// An iCalendar file for a scheduled meeting: title, time, repeat, and how to join in the description.
pub fn ics(m: &Value) -> String {
    let s = |k: &str| m.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let start = m.get("start").and_then(|v| v.as_u64()).unwrap_or(0);
    let minutes = m.get("minutes").and_then(|v| v.as_u64()).unwrap_or(60);
    let rule = match s("repeat").as_str() {
        "daily" => "RRULE:FREQ=DAILY\r\n",
        "weekly" => "RRULE:FREQ=WEEKLY\r\n",
        "monthly" => "RRULE:FREQ=MONTHLY\r\n",
        _ => "",
    };
    let mut out = String::from("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//SHKWON//MyNetMeeting//EN\r\nCALSCALE:GREGORIAN\r\nMETHOD:PUBLISH\r\nBEGIN:VEVENT\r\n");
    out.push_str(&format!("UID:{}@mynetmeeting\r\n", s("code")));
    out.push_str(&format!("DTSTAMP:{}\r\n", ics_time(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0))));
    out.push_str(&format!("DTSTART:{}\r\nDTEND:{}\r\n", ics_time(start), ics_time(start + minutes * 60_000)));
    out.push_str(rule);
    out.push_str(&format!("SUMMARY:{}\r\n", ics_text(&s("title"))));
    out.push_str(&format!("DESCRIPTION:{}\r\n", ics_text(&s("invite"))));
    out.push_str(&format!("LOCATION:{}\r\n", ics_text(&s("link"))));
    out.push_str("BEGIN:VALARM\r\nTRIGGER:-PT10M\r\nACTION:DISPLAY\r\nDESCRIPTION:Reminder\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");
    // Lines longer than 75 bytes are folded (RFC 5545).
    out.split("\r\n").filter(|l| !l.is_empty()).map(fold).collect::<Vec<_>>().join("\r\n") + "\r\n"
}

fn fold(line: &str) -> String {
    let mut out = String::new();
    let mut count = 0;
    for c in line.chars() {
        let n = c.len_utf8();
        if count + n > 75 {
            out.push_str("\r\n ");
            count = 1;
        }
        out.push(c);
        count += n;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_phone_that_refuses_the_downloads_gives_its_own_folder() {
        let base = std::env::temp_dir().join(format!("mymeet-phone-{}", std::process::id()));
        std::fs::create_dir_all(&base).unwrap();
        let file = base.join("not-a-folder");
        std::fs::write(&file, b"x").unwrap();
        let own = base.join("own");
        assert_eq!(super::phone_files(&[base.clone(), base.join("Download"), own.clone()]), base.join("Download").join("MyNetMeeting"));
        assert_eq!(super::phone_files(&[base.clone(), file, own.clone()]), own);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn names_and_unique_paths() {
        assert_eq!(safe_name("a/b:c*?.webm"), "a_b_c__.webm");
        assert_eq!(safe_name("  ..  "), "file");
        let dir = std::env::temp_dir().join(format!("mymeet-unique-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("x.txt"), "1").unwrap();
        assert_eq!(unique(&dir, "x.txt").file_name().unwrap(), "x (2).txt");
        assert_eq!(unique(&dir, "y.txt").file_name().unwrap(), "y.txt");
        let _ = std::fs::remove_dir_all(dir);
        assert_eq!(stamp(0).len(), 19);
    }

    #[test]
    fn calendar_file() {
        let text = ics(&json!({ "code": "123-4567-890", "title": "Weekly, team; sync", "start": 1_796_860_800_000u64, "minutes": 30, "repeat": "weekly", "invite": "Join: 123-4567-890\nPasscode: 1", "link": "https://h:47800/#123-4567-890" }));
        assert!(text.contains("DTSTART:20261210T000000Z\r\nDTEND:20261210T003000Z"));
        assert!(text.contains("RRULE:FREQ=WEEKLY"));
        assert!(text.contains("SUMMARY:Weekly\\, team\\; sync"));
        assert!(text.contains("Join: 123-4567-890\\nPasscode: 1"));
        assert!(text.lines().all(|l| l.len() <= 76));
    }

    #[test]
    fn recording_is_written_in_pieces() {
        let dir = std::env::temp_dir().join(format!("mymeet-rec-{}", std::process::id()));
        let r = record_begin("t", "webm", 0, Some(dir.to_string_lossy().into_owned())).unwrap();
        let id = r["id"].as_u64().unwrap();
        record_chunk(id, b"abc").unwrap();
        assert_eq!(record_chunk(id, b"de").unwrap(), 5);
        let done = record_end(id).unwrap();
        assert_eq!(std::fs::read(done["path"].as_str().unwrap()).unwrap(), b"abcde");
        assert!(record_chunk(id, b"x").is_err());
        let _ = std::fs::remove_dir_all(dir);
    }
}
