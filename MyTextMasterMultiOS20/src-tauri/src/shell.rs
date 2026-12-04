//! "Edit with MyTextMaster" in the Windows Explorer right-click menu (Settings › General, and the
//! installer). Per-user entries under HKCU\Software\Classes, so no administrator rights are needed:
//!   *\shell\MyTextMaster                       any file      → MyTextMaster.exe "file"
//!   Directory\shell\MyTextMaster               a folder      → MyTextMaster.exe "folder" (shown in the Explorer panel)
//!   Directory\Background\shell\MyTextMaster    inside a folder (empty space) → the same with %V
//! On Windows 11 they are under "Show more options" (the classic menu). Explorer reads the entries each
//! time it shows a menu: nothing has to be broadcast (SHCNE_ASSOCCHANGED would redraw the desktop).
//! Other systems: not available (their file managers have their own "Open with").

use serde::{Deserialize, Serialize};

pub const VERB: &str = "MyTextMaster";

#[derive(Debug, Deserialize)]
pub struct Labels {
    pub file: String,
    pub folder: String,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Status {
    pub available: bool,
    pub enabled: bool,
}

/// The three keys (relative to the classes root) and the argument each command passes.
#[cfg(windows)]
const KEYS: [(&str, &str, bool); 3] = [("*\\shell", "%1", false), ("Directory\\shell", "%1", true), ("Directory\\Background\\shell", "%V", true)];

#[cfg(windows)]
mod imp {
    use super::*;
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    fn classes(root: &str) -> RegKey {
        RegKey::predef(HKEY_CURRENT_USER).open_subkey(root).unwrap_or_else(|_| RegKey::predef(HKEY_CURRENT_USER).create_subkey(root).map(|(k, _)| k).expect("HKCU"))
    }

    /// Whether every entry is there and points at this program.
    pub fn status(root: &str, exe: &str) -> Status {
        let classes = classes(root);
        let enabled = KEYS.iter().all(|(base, _, _)| {
            classes
                .open_subkey(format!("{base}\\{VERB}\\command"))
                .and_then(|k| k.get_value::<String, _>(""))
                .map(|command| command.to_lowercase().contains(&exe.to_lowercase()))
                .unwrap_or(false)
        });
        Status { available: true, enabled }
    }

    pub fn set(root: &str, exe: &str, enable: bool, labels: &Labels) -> Result<Status, String> {
        let classes = classes(root);
        for (base, arg, folder) in KEYS {
            let path = format!("{base}\\{VERB}");
            if enable {
                let (key, _) = classes.create_subkey(&path).map_err(|e| format!("{path}: {e}"))?;
                key.set_value("", &if folder { labels.folder.clone() } else { labels.file.clone() }).map_err(|e| e.to_string())?;
                key.set_value("Icon", &format!("\"{exe}\",0")).map_err(|e| e.to_string())?;
                let (command, _) = key.create_subkey("command").map_err(|e| e.to_string())?;
                command.set_value("", &format!("\"{exe}\" \"{arg}\"")).map_err(|e| e.to_string())?;
            } else if classes.open_subkey(&path).is_ok() {
                classes.delete_subkey_all(&path).map_err(|e| format!("{path}: {e}"))?;
            }
        }
        Ok(status(root, exe))
    }
}

/// The classes root the entries go under.
pub const CLASSES: &str = "Software\\Classes";

pub fn status(exe: &str) -> Status {
    #[cfg(windows)]
    return imp::status(CLASSES, exe);
    #[cfg(not(windows))]
    {
        let _ = exe;
        Status { available: false, enabled: false }
    }
}

pub fn set(exe: &str, enable: bool, labels: &Labels) -> Result<Status, String> {
    #[cfg(windows)]
    return imp::set(CLASSES, exe, enable, labels);
    #[cfg(not(windows))]
    {
        let _ = (exe, enable, labels);
        Err("The Explorer menu is a Windows feature".into())
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    // A scratch root, not the real Software\Classes: the user's Explorer menu is never touched.
    const ROOT: &str = "Software\\MyTextMasterTest\\Classes";

    fn cleanup() {
        let _ = RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all("Software\\MyTextMasterTest");
    }

    #[test]
    fn adds_the_three_entries_then_removes_them() {
        cleanup();
        let exe = r"C:\Program Files\MyTextMaster\MyTextMaster.exe";
        let labels = Labels { file: "Edit with MyTextMaster".into(), folder: "Open folder in MyTextMaster".into() };
        assert!(!imp::status(ROOT, exe).enabled);
        assert!(imp::set(ROOT, exe, true, &labels).unwrap().enabled);
        let classes = RegKey::predef(HKEY_CURRENT_USER).open_subkey(ROOT).unwrap();
        let file: String = classes.open_subkey(r"*\shell\MyTextMaster\command").unwrap().get_value("").unwrap();
        assert_eq!(file, format!("\"{exe}\" \"%1\""));
        let background: String = classes.open_subkey(r"Directory\Background\shell\MyTextMaster\command").unwrap().get_value("").unwrap();
        assert_eq!(background, format!("\"{exe}\" \"%V\""));
        let label: String = classes.open_subkey(r"Directory\shell\MyTextMaster").unwrap().get_value("").unwrap();
        assert_eq!(label, "Open folder in MyTextMaster");
        // Another program's path is not "enabled" for this one.
        assert!(!imp::status(ROOT, r"C:\Other\MyTextMaster.exe").enabled);
        assert!(!imp::set(ROOT, exe, false, &labels).unwrap().enabled);
        assert!(classes.open_subkey(r"*\shell\MyTextMaster").is_err());
        cleanup();
    }
}
