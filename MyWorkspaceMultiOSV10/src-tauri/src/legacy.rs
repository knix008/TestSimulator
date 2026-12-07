//! The program was called MyWorkForce (identifier `com.shkwon.myworkforce`) before it became MyWorkspace
//! (`com.shkwon.myworkspace.multios`). Its folders hold the workspace file, the data service's database,
//! the window place and the web view's own storage (sign-in, settings). On the first start under the new
//! name what they hold is moved to the new folders, before any window (and so any web view) is made.
//! The installer may already have made the new folder (it leaves the install language there), so the
//! old folder is merged in: an entry the new folder already has is kept, the rest moves.

use std::path::{Path, PathBuf};
use tauri::Manager;

pub const LEGACY_IDENTIFIER: &str = "com.shkwon.myworkforce";

/// Moves each old folder's contents to the new folder beside it. Nothing in the new folder is overwritten.
pub fn migrate_dirs(app: &tauri::AppHandle) {
    // A test run points the program at its own folder and leaves the user's folders alone.
    if std::env::var_os("MYWORKSPACE_CONFIG_DIR").is_some() {
        return;
    }
    let path = app.path();
    let mut dirs: Vec<PathBuf> = [path.app_data_dir(), path.app_local_data_dir(), path.app_config_dir(), path.app_cache_dir()]
        .into_iter()
        .flatten()
        .collect();
    dirs.sort();
    dirs.dedup();
    for new_dir in dirs {
        if let Some(old_dir) = legacy_of(&new_dir) {
            if let Err(error) = merge_dir(&old_dir, &new_dir) {
                eprintln!("[rename] {} → {}: {error}", old_dir.display(), new_dir.display());
            }
        }
    }
}

/// The folder the old name used beside `new_dir`, when there is one.
pub fn legacy_of(new_dir: &Path) -> Option<PathBuf> {
    let old_dir = new_dir.parent()?.join(LEGACY_IDENTIFIER);
    (old_dir != new_dir && old_dir.is_dir()).then_some(old_dir)
}

/// Moves what `from` holds into `to`: a whole folder by renaming when `to` is not there, otherwise entry by
/// entry (a rename when it can, else a copy). Entries `to` already has stay as they are. `from` is removed
/// once it is empty.
pub fn merge_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    if !to.exists() {
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent)?;
        }
        if std::fs::rename(from, to).is_ok() {
            return Ok(());
        }
    }
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let source = entry.path();
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            merge_dir(&source, &target)?;
        } else if !target.exists() && std::fs::rename(&source, &target).is_err() {
            // A file the old program still holds (a lock, a log) is copied, or skipped if it cannot be read.
            if let Err(error) = std::fs::copy(&source, &target) {
                eprintln!("[rename] {}: {error}", source.display());
            }
        }
    }
    let _ = std::fs::remove_dir(from);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moves_the_old_folder_and_keeps_what_the_new_one_has() {
        let base = std::env::temp_dir().join(format!("mws-legacy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let old_dir = base.join(LEGACY_IDENTIFIER);
        let new_dir = base.join("com.shkwon.myworkspace.multios");
        std::fs::create_dir_all(old_dir.join("data")).unwrap();
        std::fs::write(old_dir.join("data").join("workspace.json"), "{\"old\":1}").unwrap();
        std::fs::write(old_dir.join("install-language"), "en").unwrap();
        // The installer of the new name already wrote its language.
        std::fs::create_dir_all(&new_dir).unwrap();
        std::fs::write(new_dir.join("install-language"), "ko").unwrap();
        assert_eq!(legacy_of(&new_dir).as_deref(), Some(old_dir.as_path()));
        merge_dir(&old_dir, &new_dir).unwrap();
        assert_eq!(std::fs::read_to_string(new_dir.join("data").join("workspace.json")).unwrap(), "{\"old\":1}");
        assert_eq!(std::fs::read_to_string(new_dir.join("install-language")).unwrap(), "ko");
        // Everything moved except the entry the new folder had; that one stays behind in the old folder.
        assert!(!old_dir.join("data").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn a_missing_new_folder_is_the_old_one_renamed() {
        let base = std::env::temp_dir().join(format!("mws-legacy-rename-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let old_dir = base.join(LEGACY_IDENTIFIER);
        let new_dir = base.join("com.shkwon.myworkspace.multios");
        std::fs::create_dir_all(old_dir.join("EBWebView")).unwrap();
        merge_dir(&old_dir, &new_dir).unwrap();
        assert!(new_dir.join("EBWebView").is_dir());
        assert!(!old_dir.exists());
        assert_eq!(legacy_of(&new_dir), None);
        let _ = std::fs::remove_dir_all(&base);
    }
}
