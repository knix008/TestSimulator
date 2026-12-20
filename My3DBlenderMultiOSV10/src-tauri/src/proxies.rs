//! Taking proxy files away: the only files this program deletes for good. A proxy lies in a folder of its own inside the proxy folder the
//! program makes beside a project, under a name only the program gives; anything else is refused, and so is every link on the way.
use crate::tr;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path};

/// The name of the folder proxies are kept in (PROXY_FOLDER in src/core/stripproxy.js).
const FOLDER: &str = "BL_proxy";

fn refused(path: &Path) -> String {
    tr!("프록시 파일이 아니므로 지우지 않습니다: {}", "This is not a proxy file, so it is not deleted: {}", path.display())
}

/// `clip_25.avi`, `clip_50_undistorted.avi` or `proxy_100.avi`.
fn is_proxy_name(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".avi") else { return false };
    let size = match stem.strip_prefix("clip_") {
        Some(rest) => rest.strip_suffix("_undistorted").unwrap_or(rest),
        None => stem.strip_prefix("proxy_").unwrap_or(""),
    };
    ["25", "50", "75", "100"].contains(&size)
}

/// Whether a file is a movie as proxies are, or empty: earlier versions emptied the ones they took away.
fn is_movie(path: &Path) -> std::io::Result<bool> {
    let mut head = Vec::new();
    File::open(path)?.take(12).read_to_end(&mut head)?;
    Ok(head.is_empty() || (head.len() == 12 && &head[..4] == b"RIFF" && &head[8..] == b"AVI "))
}

/// Deletes the proxy `path` (`<its folder>/<its name>.avi`) inside `folder`, and its own folder when nothing is left there.
/// Gives whether there was one.
pub fn delete_proxy(folder: &Path, path: &str) -> Result<bool, String> {
    let relative = Path::new(path);
    let whole = folder.join(relative);
    let parts: Vec<&str> = relative
        .components()
        .map(|part| match part {
            Component::Normal(name) => name.to_str(),
            _ => None,
        })
        .collect::<Option<_>>()
        .ok_or_else(|| refused(&whole))?;
    let [own, name] = parts[..] else { return Err(refused(&whole)) };
    if !folder.is_absolute() || folder.file_name().is_none_or(|name| name != FOLDER) || own.contains(':') || !is_proxy_name(name) {
        return Err(refused(&whole));
    }
    // None of the three may be a link: what it leads to is not ours.
    for (step, is_file) in [(folder.to_path_buf(), false), (folder.join(own), false), (whole.clone(), true)] {
        match fs::symlink_metadata(&step) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(error) => return Err(tr!("프록시를 볼 수 없습니다 ({}): {error}", "Could not look at the proxy ({}): {error}", step.display())),
            Ok(meta) if meta.file_type().is_symlink() || meta.is_file() != is_file => return Err(refused(&whole)),
            Ok(_) => {}
        }
    }
    let failed = |error: std::io::Error| tr!("프록시를 지울 수 없습니다 ({}): {error}", "Could not delete the proxy ({}): {error}", whole.display());
    let root = fs::canonicalize(folder).map_err(failed)?;
    let file = fs::canonicalize(&whole).map_err(failed)?;
    if file.parent().and_then(Path::parent) != Some(root.as_path()) || !is_movie(&file).map_err(failed)? {
        return Err(refused(&whole));
    }
    let there = fs::metadata(&file).map_err(failed)?.len() > 0;
    fs::remove_file(&file).map_err(failed)?;
    if let Some(parent) = file.parent() {
        let _ = fs::remove_dir(parent); // Only an empty one goes.
    }
    Ok(there)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    const MOVIE: &[u8] = b"RIFF\x10\0\0\0AVI LIST";

    /// A project's folder with a proxy in it.
    fn project() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join(FOLDER);
        fs::create_dir_all(folder.join("shot_c1")).unwrap();
        fs::write(folder.join("shot_c1/clip_25.avi"), MOVIE).unwrap();
        (dir, folder)
    }

    #[cfg(windows)]
    fn link_folder(to: &Path, at: &Path) {
        // A junction needs no rights of its own, unlike a symbolic link.
        let done = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(at).arg(to).output().unwrap();
        assert!(done.status.success());
    }
    #[cfg(unix)]
    fn link_folder(to: &Path, at: &Path) {
        std::os::unix::fs::symlink(to, at).unwrap();
    }

    #[test]
    fn deletes_a_proxy_and_its_empty_folder() {
        let (_dir, folder) = project();
        fs::write(folder.join("shot_c1/clip_50_undistorted.avi"), MOVIE).unwrap();
        assert_eq!(delete_proxy(&folder, "shot_c1/clip_25.avi"), Ok(true));
        assert!(!folder.join("shot_c1/clip_25.avi").exists());
        assert_eq!(delete_proxy(&folder, "shot_c1/clip_25.avi"), Ok(false), "there is none any more");
        assert_eq!(delete_proxy(&folder, "shot_c1/clip_50_undistorted.avi"), Ok(true));
        assert!(!folder.join("shot_c1").exists() && folder.exists());
    }

    #[test]
    fn an_emptied_proxy_of_an_earlier_version_goes_but_does_not_count() {
        let (_dir, folder) = project();
        fs::write(folder.join("shot_c1/proxy_100.avi"), b"").unwrap();
        assert_eq!(delete_proxy(&folder, "shot_c1/proxy_100.avi"), Ok(false));
        assert!(!folder.join("shot_c1/proxy_100.avi").exists());
    }

    #[test]
    fn refuses_paths_that_lead_outside() {
        let (dir, folder) = project();
        let outside = dir.path().join("clip_25.avi");
        fs::write(&outside, MOVIE).unwrap();
        let absolute = outside.to_string_lossy().to_string();
        for path in ["../clip_25.avi", "shot_c1/../../clip_25.avi", "..\\clip_25.avi", "clip_25.avi", "shot_c1/deeper/clip_25.avi", "./shot_c1/../clip_25.avi", "", &absolute] {
            assert!(delete_proxy(&folder, path).is_err(), "{path}");
            assert!(outside.exists(), "{path}");
        }
    }

    #[test]
    fn refuses_folders_that_are_not_the_proxy_folder() {
        let (dir, folder) = project();
        let other = dir.path().join("Pictures");
        fs::create_dir_all(other.join("shot_c1")).unwrap();
        fs::write(other.join("shot_c1/clip_25.avi"), MOVIE).unwrap();
        assert!(delete_proxy(&other, "shot_c1/clip_25.avi").is_err());
        assert!(delete_proxy(dir.path(), "BL_proxy/clip_25.avi").is_err());
        assert!(delete_proxy(&folder.join(".."), "shot_c1/clip_25.avi").is_err());
        assert!(delete_proxy(Path::new(FOLDER), "shot_c1/clip_25.avi").is_err(), "not a whole path");
        assert!(other.join("shot_c1/clip_25.avi").exists());
    }

    #[test]
    fn refuses_other_names_and_kinds_of_files() {
        let (_dir, folder) = project();
        for name in ["clip_25.mp4", "clip_25.avi.txt", "holiday.avi", "clip_30.avi", "clip_.avi", "proxy_25_undistorted.mov", "clip_25", "project.my3d"] {
            fs::write(folder.join("shot_c1").join(name), MOVIE).unwrap();
            assert!(delete_proxy(&folder, &format!("shot_c1/{name}")).is_err(), "{name}");
            assert!(folder.join("shot_c1").join(name).exists(), "{name}");
        }
        fs::create_dir(folder.join("shot_c1/clip_75.avi")).unwrap();
        assert!(delete_proxy(&folder, "shot_c1/clip_75.avi").is_err(), "a folder");
        fs::write(folder.join("shot_c1/clip_100.avi"), "a letter, not a movie").unwrap();
        assert!(delete_proxy(&folder, "shot_c1/clip_100.avi").is_err(), "what is in it");
        assert!(folder.join("shot_c1/clip_100.avi").exists());
    }

    #[test]
    fn refuses_links_on_the_way() {
        let (dir, folder) = project();
        let precious = dir.path().join("precious");
        fs::create_dir_all(precious.join("shot_c1")).unwrap();
        fs::write(precious.join("clip_25.avi"), MOVIE).unwrap();
        fs::write(precious.join("shot_c1/clip_25.avi"), MOVIE).unwrap();
        link_folder(&precious, &folder.join("linked"));
        assert!(delete_proxy(&folder, "linked/clip_25.avi").is_err(), "a clip's folder");
        let elsewhere = dir.path().join("elsewhere");
        fs::create_dir(&elsewhere).unwrap();
        link_folder(&precious, &elsewhere.join(FOLDER));
        assert!(delete_proxy(&elsewhere.join(FOLDER), "shot_c1/clip_25.avi").is_err(), "the proxy folder");
        assert!(precious.join("clip_25.avi").exists() && precious.join("shot_c1/clip_25.avi").exists());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_linked_file() {
        let (dir, folder) = project();
        let precious = dir.path().join("movie.avi");
        fs::write(&precious, MOVIE).unwrap();
        std::os::unix::fs::symlink(&precious, folder.join("shot_c1/clip_50.avi")).unwrap();
        assert!(delete_proxy(&folder, "shot_c1/clip_50.avi").is_err());
        assert!(precious.exists());
    }
}
