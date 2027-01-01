//! Prepares and starts the local engine (engine/mymeshmaker, Python): used by the desktop app
//! (src-tauri/src/engine.rs) and by the web version's `cargo xtask engine` / `serve`.
//!
//!   1. uv (one binary) is downloaded into `<engine>/bin` once;
//!   2. `uv venv` makes `<engine>/venv` with uv's own Python 3.11 (no system Python);
//!   3. `python -m mymeshmaker` runs the engine, which installs PyTorch, the models and their
//!      weights by itself on the first run. It watches `--parent-pid` and ends with that process.
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

pub const UV_VERSION: &str = "0.13.1";
pub const PYTHON_VERSION: &str = "3.11";
/// The port of the web version's engine; the desktop app takes a free one.
pub const DEFAULT_PORT: u16 = 57670;
/// The engine ends with this code to be started again (after /api/reinstall).
pub const RESTART_EXIT_CODE: i32 = 75;
/// What the engine prints once it answers, with its port.
pub const LISTENING: &str = "MYMESHMAKER_LISTENING ";

/// Where the preparation reports to: level ("info" …) and message.
pub type Log<'a> = &'a dyn Fn(&str, &str);

/// The engine folder, the same for the desktop app and the web version.
/// MYMESHMAKER_ENGINE_HOME points tests elsewhere.
pub fn engine_home() -> PathBuf {
  if let Some(dir) = std::env::var_os("MYMESHMAKER_ENGINE_HOME").filter(|d| !d.is_empty()) {
    return PathBuf::from(dir);
  }
  let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from).unwrap_or_default();
  let base = if cfg!(windows) {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|| home.join("AppData").join("Local"))
  } else if cfg!(target_os = "macos") {
    home.join("Library").join("Application Support")
  } else {
    std::env::var_os("XDG_DATA_HOME").filter(|d| !d.is_empty()).map(PathBuf::from).unwrap_or_else(|| home.join(".local").join("share"))
  };
  base.join("MyMeshMaker").join("engine")
}

/// The uv release asset for this machine and the binary inside it.
pub fn uv_asset(os: &str, arch: &str) -> (String, &'static str) {
  let cpu = if arch == "aarch64" { "aarch64" } else { "x86_64" };
  match os {
    "windows" => (format!("uv-{cpu}-pc-windows-msvc.zip"), "uv.exe"),
    "macos" => (format!("uv-{cpu}-apple-darwin.tar.gz"), "uv"),
    _ => (format!("uv-{cpu}-unknown-linux-gnu.tar.gz"), "uv"),
  }
}

pub fn venv_python(venv: &Path) -> PathBuf {
  if cfg!(windows) {
    venv.join("Scripts").join("python.exe")
  } else {
    venv.join("bin").join("python")
  }
}

pub fn quiet(cmd: &mut Command) -> &mut Command {
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
  }
  cmd
}

fn uv_env(cmd: &mut Command, home: &Path) {
  cmd
    .env("UV_PYTHON_INSTALL_DIR", home.join("python"))
    .env("UV_CACHE_DIR", home.join("uv-cache"))
    .env("UV_PYTHON_PREFERENCE", "only-managed")
    .env("UV_NO_PROGRESS", "1")
    .env("PYTHONUTF8", "1")
    .env("PYTHONIOENCODING", "utf-8");
}

// ── uv ────────────────────────────────────────────────────
/// uv in `<home>/bin`, downloaded once.
pub fn ensure_uv(log: Log, home: &Path) -> Result<PathBuf, String> {
  let (asset, exe) = uv_asset(std::env::consts::OS, std::env::consts::ARCH);
  let bin = home.join("bin").join(exe);
  if bin.is_file() {
    return Ok(bin);
  }
  let url = format!("https://github.com/astral-sh/uv/releases/download/{UV_VERSION}/{asset}");
  log("info", &format!("Downloading uv {UV_VERSION} — {url}"));
  let resp = ureq::get(&url).call().map_err(|e| format!("uv download failed: {e}"))?;
  let mut data = Vec::new();
  resp.into_reader().read_to_end(&mut data).map_err(|e| format!("uv download failed: {e}"))?;
  log("info", &format!("Unpacking uv ({} KB)", data.len() / 1024));
  let binary = if asset.ends_with(".zip") { unzip_file(&data, exe)? } else { untar_file(&data, exe)? };
  std::fs::create_dir_all(bin.parent().unwrap()).map_err(|e| e.to_string())?;
  let tmp = bin.with_extension("part");
  std::fs::write(&tmp, &binary).map_err(|e| e.to_string())?;
  #[cfg(unix)]
  {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755));
  }
  std::fs::rename(&tmp, &bin).map_err(|e| e.to_string())?;
  Ok(bin)
}

/// One file out of a zip archive, by its base name.
pub fn unzip_file(data: &[u8], name: &str) -> Result<Vec<u8>, String> {
  let mut zip = zip::ZipArchive::new(std::io::Cursor::new(data)).map_err(|e| e.to_string())?;
  for i in 0..zip.len() {
    let mut f = zip.by_index(i).map_err(|e| e.to_string())?;
    let base = f.name().rsplit('/').next().unwrap_or("").to_string();
    if base == name && f.is_file() {
      let mut out = Vec::new();
      f.read_to_end(&mut out).map_err(|e| e.to_string())?;
      return Ok(out);
    }
  }
  Err(format!("{name} is not in the archive"))
}

/// One file out of a .tar.gz archive, by its base name.
pub fn untar_file(data: &[u8], name: &str) -> Result<Vec<u8>, String> {
  let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(data));
  for entry in archive.entries().map_err(|e| e.to_string())? {
    let mut entry = entry.map_err(|e| e.to_string())?;
    let path = entry.path().map_err(|e| e.to_string())?.to_path_buf();
    if path.file_name().and_then(|n| n.to_str()) == Some(name) && entry.header().entry_type().is_file() {
      let mut out = Vec::new();
      entry.read_to_end(&mut out).map_err(|e| e.to_string())?;
      return Ok(out);
    }
  }
  Err(format!("{name} is not in the archive"))
}

// ── The environment ───────────────────────────────────────
/// The Python of `<home>/venv`, made with uv the first time.
pub fn ensure_venv(log: Log, home: &Path, uv: &Path) -> Result<PathBuf, String> {
  let venv = home.join("venv");
  let py = venv_python(&venv);
  if py.is_file() {
    return Ok(py);
  }
  log("info", &format!("Creating the Python {PYTHON_VERSION} environment in {} (uv downloads Python itself) …", venv.display()));
  let mut cmd = Command::new(uv);
  cmd.arg("venv").arg("--python").arg(PYTHON_VERSION).arg(&venv);
  uv_env(&mut cmd, home);
  quiet(&mut cmd).stdout(Stdio::piped()).stderr(Stdio::piped()).stdin(Stdio::null());
  let out = cmd.output().map_err(|e| format!("uv venv: {e}"))?;
  for line in String::from_utf8_lossy(&out.stdout).lines().chain(String::from_utf8_lossy(&out.stderr).lines()) {
    if !line.trim().is_empty() {
      log("info", line);
    }
  }
  if !out.status.success() || !py.is_file() {
    return Err(format!("uv venv failed ({})", out.status));
  }
  Ok(py)
}

/// The engine's process, its output left to the caller. `src` is the folder that holds mymeshmaker/.
pub fn command(py: &Path, uv: &Path, home: &Path, src: &Path, host: Option<&str>, port: u16) -> Command {
  let mut cmd = Command::new(py);
  cmd.args(["-u", "-m", "mymeshmaker", "--home"]).arg(home).args(["--port", &port.to_string()]);
  if let Some(host) = host {
    cmd.args(["--host", host]);
  }
  cmd.arg("--uv").arg(uv).args(["--parent-pid", &std::process::id().to_string()]).env("PYTHONPATH", src).env("PYTHONUNBUFFERED", "1");
  uv_env(&mut cmd, home);
  cmd.stdin(Stdio::null());
  cmd
}

/// What the engine keeps in its folder; its settings (hf-token,
/// engine-prefs.json) are not among them.
pub const ENGINE_PARTS: [&str; 11] = [
  "venv", "python", "uv-cache", "u2net", "bin", "models", "runtimes", "downloads", "work", "install-state.json", "constraints.txt",
];
/// In the engine folder after the user removed the engine: it is then not
/// started (and so installed again) with the program, only when it is needed.
pub const REMOVED: &str = "engine-removed";

/// Deletes the engine's parts from `home`, nothing else that may be there.
pub fn remove_parts(home: &Path) -> Result<(), String> {
  for name in ENGINE_PARTS {
    let path = home.join(name);
    let gone = match std::fs::symlink_metadata(&path) {
      Err(_) => continue,
      Ok(m) if m.is_dir() => std::fs::remove_dir_all(&path),
      Ok(_) => std::fs::remove_file(&path),
    };
    gone.map_err(|e| format!("{}: {e}", path.display()))?;
  }
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::io::Write;

  #[test]
  fn uv_assets_per_platform() {
    assert_eq!(uv_asset("windows", "x86_64"), ("uv-x86_64-pc-windows-msvc.zip".into(), "uv.exe"));
    assert_eq!(uv_asset("macos", "aarch64"), ("uv-aarch64-apple-darwin.tar.gz".into(), "uv"));
    assert_eq!(uv_asset("linux", "x86_64"), ("uv-x86_64-unknown-linux-gnu.tar.gz".into(), "uv"));
  }

  #[test]
  fn engine_home_can_be_overridden() {
    std::env::set_var("MYMESHMAKER_ENGINE_HOME", "/tmp/sf3d-test-home");
    assert_eq!(engine_home(), PathBuf::from("/tmp/sf3d-test-home"));
    std::env::remove_var("MYMESHMAKER_ENGINE_HOME");
    assert!(engine_home().ends_with(Path::new("MyMeshMaker").join("engine")));
  }

  #[test]
  fn removing_takes_the_engine_and_leaves_the_rest() {
    let home = std::env::temp_dir().join(format!("mymeshmaker-remove-{}", std::process::id()));
    std::fs::create_dir_all(home.join("venv").join("Lib")).unwrap();
    std::fs::create_dir_all(home.join("models").join("triposr")).unwrap();
    std::fs::create_dir_all(home.join("mine")).unwrap();
    for f in ["venv/Lib/a.py", "install-state.json", "hf-token", "mine/keep.txt"] {
      std::fs::write(home.join(f), "x").unwrap();
    }
    remove_parts(&home).unwrap();
    let mut left: Vec<String> = std::fs::read_dir(&home).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().to_string()).collect();
    left.sort();
    assert_eq!(left, ["hf-token", "mine"]);
    remove_parts(&home).unwrap(); // nothing there: nothing to do
    std::fs::remove_dir_all(&home).unwrap();
  }

  #[test]
  fn archives_yield_the_named_file() {
    // zip
    let mut buf = std::io::Cursor::new(Vec::new());
    {
      let mut w = zip::ZipWriter::new(&mut buf);
      w.start_file("uv-x/uv.exe", zip::write::SimpleFileOptions::default()).unwrap();
      w.write_all(b"MZ-binary").unwrap();
      w.finish().unwrap();
    }
    assert_eq!(unzip_file(buf.get_ref(), "uv.exe").unwrap(), b"MZ-binary");
    assert!(unzip_file(buf.get_ref(), "uvx.exe").is_err());
    // tar.gz
    let mut tar_bytes = Vec::new();
    {
      let gz = flate2::write::GzEncoder::new(&mut tar_bytes, flate2::Compression::fast());
      let mut t = tar::Builder::new(gz);
      let data = b"ELF-binary";
      let mut h = tar::Header::new_gnu();
      h.set_size(data.len() as u64);
      h.set_mode(0o755);
      h.set_cksum();
      t.append_data(&mut h, "uv-x86_64-unknown-linux-gnu/uv", &data[..]).unwrap();
      t.into_inner().unwrap().finish().unwrap();
    }
    assert_eq!(untar_file(&tar_bytes, "uv").unwrap(), b"ELF-binary");
  }

  #[test]
  fn the_engine_command_names_its_folders_and_our_process() {
    let cmd = command(Path::new("py"), Path::new("uv"), Path::new("home"), Path::new("src"), Some("0.0.0.0"), 57670);
    let args: Vec<String> = cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
    let pid = std::process::id().to_string();
    assert_eq!(args, ["-u", "-m", "mymeshmaker", "--home", "home", "--port", "57670", "--host", "0.0.0.0", "--uv", "uv", "--parent-pid", &pid]);
    assert!(cmd.get_envs().any(|(k, v)| k == "PYTHONPATH" && v == Some(std::ffi::OsStr::new("src"))));
  }
}
