//! What a macro may learn and do about files, after the page has asked the user for the file or its
//! folder (src/extras/vbadocs.js). Nothing here deletes, moves or starts anything.
use crate::tr;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// Programs and scripts are not written for macros.
const RISKY: [&str; 34] = [
    "exe", "com", "scr", "pif", "cpl", "dll", "ocx", "sys", "drv", "msi", "msp", "mst", "bat", "cmd", "ps1", "psm1", "psd1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "hta", "lnk", "url", "reg", "inf", "jar", "sh", "app", "desktop",
    "scf", "library-ms",
];

pub fn risky(path: &Path) -> bool {
    // Windows leaves dots and blanks at the end of a name away.
    let name = path.file_name().map(|n| n.to_string_lossy().trim_end_matches(['.', ' ']).to_lowercase()).unwrap_or_default();
    name.contains(':') || name.rsplit_once('.').is_some_and(|(_, e)| RISKY.contains(&e))
}

fn item(path: &Path) -> Option<Value> {
    let meta = fs::metadata(path).ok()?;
    let ms = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
    Some(json!({ "path": path.to_string_lossy(), "folder": meta.is_dir(), "size": if meta.is_dir() { 0 } else { meta.len() }, "ms": ms }))
}

/// `*` and `?` in a name, letters of any case.
pub(crate) fn fits(pattern: &[char], name: &[char]) -> bool {
    match pattern.first() {
        None => name.is_empty(),
        Some('*') => (0..=name.len()).any(|i| fits(&pattern[1..], &name[i..])),
        Some('?') => !name.is_empty() && fits(&pattern[1..], &name[1..]),
        Some(c) => name.first() == Some(c) && fits(&pattern[1..], &name[1..]),
    }
}

fn entries(folder: &Path) -> Result<Vec<PathBuf>, String> {
    let list = fs::read_dir(folder).map_err(|e| tr!("폴더를 읽을 수 없습니다 ({}): {e}", "Could not read the folder ({}): {e}", folder.display()))?;
    let mut out: Vec<PathBuf> = list.flatten().take(100_000).map(|e| e.path()).collect();
    out.sort_by_key(|p| p.to_string_lossy().to_lowercase());
    Ok(out)
}

fn work(what: &str, path: &Path, to: Option<&Path>, folders: bool) -> Result<Value, String> {
    if !path.is_absolute() || to.is_some_and(|t| !t.is_absolute()) {
        return Err(tr!("전체 경로가 아닙니다: {}", "Not a full path: {}", path.display()));
    }
    Ok(match what {
        "stat" => item(path).unwrap_or(Value::Null),
        "list" => json!({ "items": entries(path)?.iter().filter_map(|p| item(p)).collect::<Vec<_>>() }),
        "dir" => {
            let text = path.to_string_lossy().to_string();
            let (folder, pattern) = match text.rfind(['\\', '/']) {
                Some(i) => (PathBuf::from(&text[..=i]), text[i + 1..].to_lowercase()),
                None => return Ok(json!({ "names": [] })),
            };
            let pattern: Vec<char> = if pattern.is_empty() || pattern == "*.*" { vec!['*'] } else { pattern.chars().collect() };
            let names: Vec<String> = entries(&folder)
                .unwrap_or_default()
                .iter()
                .filter(|p| folders || !p.is_dir())
                .filter_map(|p| p.file_name().map(|n| n.to_string_lossy().to_string()))
                .filter(|n| fits(&pattern, &n.to_lowercase().chars().collect::<Vec<_>>()))
                .collect();
            json!({ "names": names })
        }
        "mkdir" => {
            fs::create_dir(path).map_err(|e| tr!("폴더를 만들 수 없습니다 ({}): {e}", "Could not make the folder ({}): {e}", path.display()))?;
            Value::Bool(true)
        }
        "copy" => {
            let to = to.ok_or("copy: no target")?;
            if risky(to) {
                return Err(tr!("매크로는 프로그램 파일을 만들 수 없습니다: {}", "Macros cannot make program files: {}", to.display()));
            }
            fs::copy(path, to).map_err(|e| tr!("파일을 복사할 수 없습니다 ({}): {e}", "Could not copy the file ({}): {e}", path.display()))?;
            Value::Bool(true)
        }
        _ => return Err(format!("unknown: {what}")),
    })
}

/// stat, list, dir, mkdir and copy for a running macro.
#[tauri::command]
pub async fn macro_files(what: String, path: PathBuf, to: Option<PathBuf>, folders: Option<bool>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || work(&what, &path, to.as_deref(), folders.unwrap_or(false))).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_for_macros() {
        let dir = std::env::temp_dir().join(format!("myomnidocs-macrofiles-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let at = |n: &str| dir.join(n);
        fs::write(at("a1.csv"), "12345").unwrap();
        fs::write(at("b.txt"), "x").unwrap();
        assert_eq!(work("stat", &at("a1.csv"), None, false).unwrap()["size"], 5);
        assert!(work("stat", &at("none"), None, false).unwrap().is_null());
        assert_eq!(work("mkdir", &at("sub"), None, false).unwrap(), true);
        assert!(work("mkdir", &at("sub"), None, false).is_err());
        assert_eq!(work("dir", &at("A?.*"), None, false).unwrap()["names"], json!(["a1.csv"]));
        assert_eq!(work("dir", &at("*.*"), None, true).unwrap()["names"], json!(["a1.csv", "b.txt", "sub"]));
        assert_eq!(work("copy", &at("b.txt"), Some(&at("c.txt")), false).unwrap(), true);
        for bad in ["run.exe", "run.BAT", "run.ps1 ", "a.txt:b.exe"] {
            assert!(work("copy", &at("b.txt"), Some(&at(bad)), false).is_err(), "{bad}");
        }
        assert_eq!(work("list", &dir, None, false).unwrap()["items"].as_array().unwrap().len(), 4);
        assert!(work("stat", Path::new("relative"), None, false).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
