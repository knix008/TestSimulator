//! The desktop's Python environment (Settings › Packages, Models, Datasets) and its jobs.
//!
//! Everything lives in one folder of the user's local app data (`packages/`), so removing the
//! program (or "Remove" in the settings) takes it all away:
//!
//! ```text
//! packages/python/     a relocatable CPython (python-build-standalone), with pip's packages inside
//! packages/weights/    <model>.pt downloaded from the model release
//! packages/models/     <model>.onnx made from the weights (what the inference engine loads)
//! packages/datasets/   downloaded datasets, each with a data.yaml whose `path` is the folder
//! packages/work/       the bundled datasets copied to a writable place (training writes caches)
//! packages/runs/       training and validation results
//! packages/config/     the Ultralytics settings (kept here, not in the user's home)
//! ```
//!
//! What to install (the Python build's address and SHA-256, the PyTorch index, the pip packages)
//! comes from the page's catalog (src/yolo/catalog.js), so the two can never disagree. Downloads are
//! checked against their SHA-256 before they are used. Progress goes out as `pkg-progress`
//! events ({op, text, fraction}); a job's events as `job-event` ({id, type, …}).
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

use crate::tr;

/// Set by `env_cancel`: the running download or pip stops at its next step.
static CANCEL: AtomicBool = AtomicBool::new(false);
/// One install, download or removal at a time.
static BUSY: Mutex<()> = Mutex::new(());
/// The running Python jobs: id → process id (job_cancel kills it).
static JOBS: Mutex<Vec<(String, u32)>> = Mutex::new(Vec::new());
static CANCELLED_JOBS: Mutex<Vec<String>> = Mutex::new(Vec::new());

const CANCELLED: &str = "cancelled";

// ───────────────────────── places

/// The packages folder (MYYOLOWORKS_PACKAGES_DIR points tests elsewhere).
pub fn packages_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("MYYOLOWORKS_PACKAGES_DIR") {
        return Ok(PathBuf::from(dir));
    }
    app.path()
        .app_local_data_dir()
        .map(|dir| dir.join("packages"))
        .map_err(|error| tr!("패키지 폴더를 찾을 수 없습니다: {error}", "The packages folder was not found: {error}"))
}

/// Where the program's own files are (models/, samples/, catalog/, python/): the resource folder of
/// an installed program, or the source tree while developing.
pub fn resources_dir(app: &AppHandle) -> PathBuf {
    if let Some(dir) = std::env::var_os("MYYOLOWORKS_RESOURCES_DIR") {
        return PathBuf::from(dir);
    }
    if let Ok(dir) = app.path().resource_dir() {
        if dir.join("python").join("yoloworks_worker.py").is_file() {
            return dir;
        }
    }
    // cargo run / tauri dev: src-tauri/../
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..")
}

fn managed_python(root: &Path) -> PathBuf {
    if cfg!(windows) {
        root.join("python").join("python.exe")
    } else {
        root.join("python").join("bin").join("python3")
    }
}

/// The Python to use: the user's own (Settings › Packages › custom) or the managed one.
fn python_exe(root: &Path, custom: Option<&str>) -> PathBuf {
    match custom.map(str::trim).filter(|path| !path.is_empty()) {
        Some(path) => PathBuf::from(path),
        None => managed_python(root),
    }
}

/// "windows-x86_64", "linux-aarch64", "macos-aarch64" … (the keys of catalog.js PYTHON_BUILDS).
pub fn platform_key() -> String {
    let os = match std::env::consts::OS {
        "macos" => "macos",
        "windows" => "windows",
        _ => "linux",
    };
    format!("{os}-{}", std::env::consts::ARCH)
}

/// A command without a console window (Windows), with Python's output in UTF-8 and unbuffered.
fn python_command(exe: &Path, root: &Path) -> Command {
    let mut command = Command::new(exe);
    command
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONUTF8", "1")
        .env("PYTHONUNBUFFERED", "1")
        .env("PIP_DISABLE_PIP_VERSION_CHECK", "1")
        .env("PIP_NO_INPUT", "1")
        .env("YOLO_CONFIG_DIR", root.join("config"))
        .stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

// ───────────────────────── status

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelEntry {
    id: String,
    pt: Option<PathBuf>,
    onnx: Option<PathBuf>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatasetEntry {
    id: String,
    dir: PathBuf,
    yaml: PathBuf,
}

/// Versions of what is installed in a Python, read from the package metadata (fast: nothing is imported).
const PROBE: &str = r#"
import json, sys
from importlib import metadata
def v(name):
    try:
        return metadata.version(name)
    except Exception:
        return None
print(json.dumps({"python": sys.version.split()[0], "torch": v("torch"), "torchvision": v("torchvision"), "ultralytics": v("ultralytics"), "onnx": v("onnx"), "onnxslim": v("onnxslim")}))
"#;

fn probe(exe: &Path, root: &Path) -> Option<Value> {
    if !exe.is_file() {
        return None;
    }
    let output = python_command(exe, root).args(["-I", "-c", PROBE]).output().ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines().rev().find_map(|line| serde_json::from_str(line.trim()).ok())
}

/// The name of an NVIDIA GPU, if nvidia-smi knows one (asked once).
fn gpu_name() -> Option<String> {
    static GPU: OnceLock<Option<String>> = OnceLock::new();
    GPU.get_or_init(|| {
        if cfg!(target_os = "macos") {
            return None;
        }
        let mut command = Command::new("nvidia-smi");
        command.args(["--query-gpu=name", "--format=csv,noheader"]).stdin(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        let output = command.output().ok()?;
        let name = String::from_utf8_lossy(&output.stdout).lines().next()?.trim().to_string();
        (output.status.success() && !name.is_empty()).then_some(name)
    })
    .clone()
}

fn files_with(dir: &Path, extension: &str) -> Vec<(String, PathBuf)> {
    let mut out: Vec<(String, PathBuf)> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|e| e.eq_ignore_ascii_case(extension)) && path.is_file())
        .filter_map(|path| Some((path.file_stem()?.to_string_lossy().to_string(), path)))
        .collect();
    out.sort();
    out
}

/// Settings › Packages: what is installed, where, and the models and datasets on this computer.
pub fn status(app: &AppHandle, custom: Option<String>) -> Result<Value, String> {
    let root = packages_dir(app)?;
    let exe = python_exe(&root, custom.as_deref());
    let managed = custom.as_deref().map(str::trim).filter(|path| !path.is_empty()).is_none();
    let found = probe(&exe, &root);
    let get = |key: &str| found.as_ref().and_then(|value| value.get(key)).and_then(Value::as_str).map(str::to_string);
    let torch = get("torch");
    let cuda = torch.as_deref().and_then(|version| version.split_once("+cu")).map(|(_, cu)| format!("{}.{}", &cu[..cu.len().saturating_sub(1)], &cu[cu.len().saturating_sub(1)..]));
    let mut models: Vec<ModelEntry> = Vec::new();
    for (id, path) in files_with(&root.join("weights"), "pt") {
        models.push(ModelEntry { id, pt: Some(path), onnx: None });
    }
    for (id, path) in files_with(&root.join("models"), "onnx") {
        match models.iter_mut().find(|entry| entry.id == id) {
            Some(entry) => entry.onnx = Some(path),
            None => models.push(ModelEntry { id, pt: None, onnx: Some(path) }),
        }
    }
    models.sort_by(|a, b| a.id.cmp(&b.id));
    let datasets: Vec<DatasetEntry> = std::fs::read_dir(root.join("datasets"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|dir| dir.is_dir())
        .filter_map(|dir| {
            let id = dir.file_name()?.to_string_lossy().to_string();
            let yaml = dir.join("data.yaml");
            let yaml = if yaml.is_file() { yaml } else { dir.clone() };
            Some(DatasetEntry { id, dir, yaml })
        })
        .collect();
    Ok(json!({
        "platformKey": platform_key(),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "resources": resources_dir(app),
        "gpu": gpu_name(),
        "dirs": {
            "root": root,
            "python": root.join("python"),
            "weights": root.join("weights"),
            "models": root.join("models"),
            "datasets": root.join("datasets"),
            "runs": root.join("runs"),
        },
        "python": { "installed": found.is_some(), "version": get("python"), "path": exe, "managed": managed },
        "torch": { "installed": torch.is_some(), "version": torch, "cuda": cuda.is_some(), "cudaVersion": cuda, "mps": cfg!(target_os = "macos") && cfg!(target_arch = "aarch64") && get("torch").is_some() },
        "ultralytics": { "installed": get("ultralytics").is_some(), "version": get("ultralytics"), "onnx": get("onnx") },
        "models": models,
        "datasets": datasets,
        "autoInstallOnStart": false,
    }))
}

// ───────────────────────── progress, download

fn progress(app: &AppHandle, op: &str, text: &str, fraction: Option<f64>) {
    let _ = app.emit("pkg-progress", json!({ "op": op, "text": text, "fraction": fraction }));
}

fn mb(bytes: u64) -> String {
    format!("{:.1} MB", bytes as f64 / 1_048_576.0)
}

fn check_cancel() -> Result<(), String> {
    if CANCEL.load(Ordering::SeqCst) {
        Err(CANCELLED.into())
    } else {
        Ok(())
    }
}

/// Downloads `url` to `target` (through a .part file), checks its size and SHA-256.
pub fn download(app: &AppHandle, op: &str, label: &str, url: &str, sha256: &str, bytes: u64, target: &Path) -> Result<(), String> {
    if let Some(dir) = target.parent() {
        std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    }
    let part = target.with_extension("part");
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(20)).timeout_read(Duration::from_secs(60)).build();
    let response = agent.get(url).set("User-Agent", "MyYOLOWorks").call().map_err(|error| tr!("내려받을 수 없습니다 ({url}): {error}", "Could not download {url}: {error}"))?;
    let total = response.header("Content-Length").and_then(|value| value.parse::<u64>().ok()).unwrap_or(bytes);
    let mut reader = response.into_reader();
    let mut file = std::fs::File::create(&part).map_err(|error| error.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 256 * 1024];
    let mut done: u64 = 0;
    let mut last = std::time::Instant::now();
    let result = (|| -> Result<(), String> {
        loop {
            check_cancel()?;
            let n = reader.read(&mut buffer).map_err(|error| tr!("내려받는 중 끊겼습니다: {error}", "The download broke off: {error}"))?;
            if n == 0 {
                break;
            }
            hasher.update(&buffer[..n]);
            file.write_all(&buffer[..n]).map_err(|error| error.to_string())?;
            done += n as u64;
            if last.elapsed() > Duration::from_millis(150) {
                last = std::time::Instant::now();
                let fraction = if total > 0 { Some((done as f64 / total as f64).min(1.0)) } else { None };
                progress(app, op, &format!("{label}: {} / {}", mb(done), mb(total)), fraction);
            }
        }
        file.flush().map_err(|error| error.to_string())?;
        Ok(())
    })();
    drop(file);
    if let Err(error) = result {
        let _ = std::fs::remove_file(&part);
        return Err(error);
    }
    let digest = format!("{:x}", hasher.finalize());
    if !sha256.is_empty() && !digest.eq_ignore_ascii_case(sha256) {
        let _ = std::fs::remove_file(&part);
        return Err(tr!("내려받은 파일이 손상되었습니다 (SHA-256이 다릅니다): {label}", "The downloaded file is damaged (its SHA-256 differs): {label}"));
    }
    progress(app, op, &format!("{label}: {}", mb(done)), Some(1.0));
    std::fs::rename(&part, target).map_err(|error| error.to_string())
}

// ───────────────────────── install, remove

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PythonBuild {
    url: String,
    sha256: String,
    bytes: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallPlan {
    python: Option<PythonBuild>,
    python_path: Option<String>,
    torch_index: String,
    torch_variant: String,
    ultralytics: Vec<String>,
}

/// Runs a command, its output lines going out as progress text; stops it when cancelled.
fn run_streamed(app: &AppHandle, op: &str, label: &str, mut command: Command) -> Result<(), String> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|error| tr!("실행할 수 없습니다: {error}", "Could not start it: {error}"))?;
    let (sender, receiver) = mpsc::channel::<String>();
    let mut readers = Vec::new();
    for stream in [child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>)].into_iter().flatten() {
        let sender = sender.clone();
        readers.push(std::thread::spawn(move || {
            for line in BufReader::new(stream).lines().map_while(Result::ok) {
                let _ = sender.send(line);
            }
        }));
    }
    drop(sender);
    let mut tail: Vec<String> = Vec::new();
    let status = loop {
        if CANCEL.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(CANCELLED.into());
        }
        match receiver.recv_timeout(Duration::from_millis(200)) {
            Ok(line) => {
                let line = line.trim().to_string();
                if !line.is_empty() {
                    progress(app, op, &format!("{label}: {}", line.chars().take(160).collect::<String>()), None);
                    tail.push(line);
                    if tail.len() > 12 {
                        tail.remove(0);
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break child.wait().map_err(|error| error.to_string())?,
        }
    };
    for reader in readers {
        let _ = reader.join();
    }
    if status.success() {
        Ok(())
    } else {
        Err(format!("{label}: {}\n{}", status, tail.join("\n")))
    }
}

fn pip(exe: &Path, root: &Path, args: &[&str]) -> Command {
    let mut command = python_command(exe, root);
    command.args(["-m", "pip"]).args(args).args(["--progress-bar", "off"]);
    command
}

fn install_python(app: &AppHandle, op: &str, root: &Path, build: &PythonBuild) -> Result<(), String> {
    let archive = root.join("downloads").join("python.tar.gz");
    download(app, op, "Python", &build.url, &build.sha256, build.bytes, &archive)?;
    check_cancel()?;
    progress(app, op, &tr!("Python 압축을 푸는 중…", "Unpacking Python…"), None);
    let target = root.join("python");
    if target.exists() {
        std::fs::remove_dir_all(&target).map_err(|error| tr!("이전 Python을 지울 수 없습니다: {error}", "The previous Python could not be removed: {error}"))?;
    }
    // The archive holds a single top folder, python/.
    let file = std::fs::File::open(&archive).map_err(|error| error.to_string())?;
    let mut tarball = tar::Archive::new(flate2::read::GzDecoder::new(file));
    tarball.unpack(root).map_err(|error| tr!("Python 압축을 풀 수 없습니다: {error}", "Python could not be unpacked: {error}"))?;
    let _ = std::fs::remove_file(&archive);
    if !managed_python(root).is_file() {
        return Err(tr!("Python을 풀었지만 실행 파일이 없습니다", "Python was unpacked but its program is missing"));
    }
    Ok(())
}

fn install_torch(app: &AppHandle, op: &str, root: &Path, exe: &Path, plan: &InstallPlan) -> Result<(), String> {
    let mut args = vec!["install", "--upgrade", "torch", "torchvision"];
    if !plan.torch_index.is_empty() {
        args.extend(["--index-url", plan.torch_index.as_str()]);
    }
    progress(app, op, &format!("PyTorch ({})…", plan.torch_variant), None);
    run_streamed(app, op, "PyTorch", pip(exe, root, &args))
}

fn install_ultralytics(app: &AppHandle, op: &str, root: &Path, exe: &Path, plan: &InstallPlan) -> Result<(), String> {
    let mut args = vec!["install", "--upgrade"];
    args.extend(plan.ultralytics.iter().map(String::as_str));
    run_streamed(app, op, "Ultralytics", pip(exe, root, &args))
}

/// Installs one step (python, torch, ultralytics) or every missing one ("all"; all of them again when
/// none is missing). Torch and Ultralytics are installed again over themselves (pip --upgrade).
pub fn install(app: &AppHandle, step: &str, op: &str, plan: InstallPlan) -> Result<(), String> {
    let _busy = BUSY.try_lock().map_err(|_| tr!("다른 설치가 진행 중입니다", "Another installation is running"))?;
    CANCEL.store(false, Ordering::SeqCst);
    let root = packages_dir(app)?;
    std::fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    let custom = plan.python_path.as_deref().map(str::trim).filter(|path| !path.is_empty()).map(str::to_string);
    let exe = python_exe(&root, custom.as_deref());
    let found = probe(&exe, &root);
    let has = |key: &str| found.as_ref().and_then(|value| value.get(key)).is_some_and(|value| !value.is_null());
    let all = step == "all";
    let everything = all && found.is_some() && has("torch") && has("ultralytics");
    let want_python = step == "python" || (all && (found.is_none() || everything));
    let want_torch = step == "torch" || (all && (!has("torch") || everything));
    let want_ultra = step == "ultralytics" || (all && (!has("ultralytics") || everything));
    if want_python {
        if custom.is_some() {
            if found.is_none() {
                return Err(tr!("지정한 Python을 실행할 수 없습니다: {}", "The chosen Python does not run: {}", exe.display()));
            }
        } else {
            let build = plan.python.as_ref().ok_or_else(|| tr!("이 컴퓨터용 Python이 없습니다 ({})", "There is no Python build for this computer ({})", platform_key()))?;
            install_python(app, op, &root, build)?;
        }
    }
    if (want_torch || want_ultra) && probe(&exe, &root).is_none() {
        return Err(tr!("먼저 Python을 설치하세요", "Install Python first"));
    }
    if want_torch {
        check_cancel()?;
        install_torch(app, op, &root, &exe, &plan)?;
    }
    if want_ultra {
        check_cancel()?;
        install_ultralytics(app, op, &root, &exe, &plan)?;
    }
    progress(app, op, &tr!("설치를 마쳤습니다", "Installed"), Some(1.0));
    Ok(())
}

/// Removes one step: the managed Python (with every package in it), or PyTorch / Ultralytics from the Python.
pub fn remove(app: &AppHandle, step: &str, custom: Option<String>) -> Result<(), String> {
    let _busy = BUSY.try_lock().map_err(|_| tr!("다른 설치가 진행 중입니다", "Another installation is running"))?;
    CANCEL.store(false, Ordering::SeqCst);
    let root = packages_dir(app)?;
    let exe = python_exe(&root, custom.as_deref());
    match step {
        "python" => {
            if custom.as_deref().is_some_and(|path| !path.trim().is_empty()) {
                return Err(tr!("직접 지정한 Python은 지우지 않습니다", "A Python chosen by you is not removed"));
            }
            let dir = root.join("python");
            if dir.exists() {
                std::fs::remove_dir_all(&dir).map_err(|error| tr!("Python을 지울 수 없습니다: {error}", "Python could not be removed: {error}"))?;
            }
            Ok(())
        }
        "torch" => run_streamed(app, "remove", "PyTorch", pip(&exe, &root, &["uninstall", "-y", "torch", "torchvision"])),
        "ultralytics" => run_streamed(app, "remove", "Ultralytics", pip(&exe, &root, &["uninstall", "-y", "ultralytics", "onnxslim"])),
        _ => Err(format!("unknown package {step}")),
    }
}

pub fn cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

// ───────────────────────── models

fn safe_id(id: &str) -> Result<&str, String> {
    if !id.is_empty() && id.len() < 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.') && !id.contains("..") {
        Ok(id)
    } else {
        Err(format!("bad id {id}"))
    }
}

pub fn model_download(app: &AppHandle, id: &str, url: &str, sha256: &str, bytes: u64, op: &str) -> Result<PathBuf, String> {
    let id = safe_id(id)?;
    let _busy = BUSY.try_lock().map_err(|_| tr!("다른 설치가 진행 중입니다", "Another installation is running"))?;
    CANCEL.store(false, Ordering::SeqCst);
    let target = packages_dir(app)?.join("weights").join(format!("{id}.pt"));
    download(app, op, &format!("{id}.pt"), url, sha256, bytes, &target)?;
    Ok(target)
}

pub fn model_remove(app: &AppHandle, id: &str) -> Result<(), String> {
    let id = safe_id(id)?;
    let root = packages_dir(app)?;
    for path in [root.join("weights").join(format!("{id}.pt")), root.join("models").join(format!("{id}.onnx"))] {
        if path.exists() {
            std::fs::remove_file(&path).map_err(|error| tr!("지울 수 없습니다 ({}): {error}", "Could not remove {}: {error}", path.display()))?;
        }
    }
    Ok(())
}

// ───────────────────────── datasets

/// The data.yaml text with `path:` set to the dataset's folder (Ultralytics reads the rest relative to it).
pub fn yaml_with_path(text: &str, dir: &Path) -> String {
    let full = dir.to_string_lossy().replace('\\', "/");
    let mut replaced = false;
    let mut out: Vec<String> = text
        .lines()
        .map(|line| {
            if !replaced && line.trim_start().starts_with("path:") && !line.starts_with(' ') {
                replaced = true;
                format!("path: \"{full}\"")
            } else {
                line.to_string()
            }
        })
        .collect();
    if !replaced {
        out.insert(0, format!("path: \"{full}\""));
    }
    out.join("\n") + "\n"
}

/// Unpacks a zip into `target`; a single top folder in the archive is taken away.
fn unzip(archive: &Path, target: &Path) -> Result<(), String> {
    let file = std::fs::File::open(archive).map_err(|error| error.to_string())?;
    let mut zip = zip::ZipArchive::new(file).map_err(|error| tr!("압축 파일을 읽을 수 없습니다: {error}", "The archive could not be read: {error}"))?;
    let names: Vec<String> = (0..zip.len()).filter_map(|i| zip.by_index(i).ok().and_then(|f| f.enclosed_name()).map(|p| p.to_string_lossy().replace('\\', "/"))).collect();
    let tops: std::collections::BTreeSet<&str> = names.iter().filter_map(|name| name.split('/').next()).filter(|top| !top.is_empty() && *top != "__MACOSX").collect();
    let strip = if tops.len() == 1 && names.iter().all(|name| name.contains('/') || name.ends_with('/')) { tops.iter().next().map(|top| format!("{top}/")) } else { None };
    for i in 0..zip.len() {
        check_cancel()?;
        let mut entry = zip.by_index(i).map_err(|error| error.to_string())?;
        let Some(name) = entry.enclosed_name() else { continue };
        let name = name.to_string_lossy().replace('\\', "/");
        if name.starts_with("__MACOSX") {
            continue;
        }
        let relative = match &strip {
            Some(prefix) => match name.strip_prefix(prefix.as_str()) {
                Some(rest) => rest.to_string(),
                None => continue,
            },
            None => name,
        };
        if relative.is_empty() {
            continue;
        }
        let path = target.join(&relative);
        if entry.is_dir() {
            std::fs::create_dir_all(&path).map_err(|error| error.to_string())?;
            continue;
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let mut out = std::fs::File::create(&path).map_err(|error| error.to_string())?;
        std::io::copy(&mut entry, &mut out).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn dataset_download(app: &AppHandle, id: &str, url: &str, sha256: &str, bytes: u64, op: &str) -> Result<PathBuf, String> {
    let id = safe_id(id)?;
    let _busy = BUSY.try_lock().map_err(|_| tr!("다른 설치가 진행 중입니다", "Another installation is running"))?;
    CANCEL.store(false, Ordering::SeqCst);
    let root = packages_dir(app)?;
    let archive = root.join("downloads").join(format!("{id}.zip"));
    download(app, op, &format!("{id}.zip"), url, sha256, bytes, &archive)?;
    progress(app, op, &tr!("압축을 푸는 중…", "Unpacking…"), None);
    let dir = root.join("datasets").join(id);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|error| error.to_string())?;
    }
    let unpacked = unzip(&archive, &dir);
    let _ = std::fs::remove_file(&archive);
    if let Err(error) = unpacked {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(error);
    }
    // Detection, segmentation, pose and OBB sets get their data.yaml (from catalog/datasets/);
    // classification sets are read from the folder itself.
    let source = resources_dir(app).join("catalog").join("datasets").join(format!("{id}.yaml"));
    if let Ok(text) = std::fs::read_to_string(&source) {
        std::fs::write(dir.join("data.yaml"), yaml_with_path(&text, &dir)).map_err(|error| error.to_string())?;
        return Ok(dir.join("data.yaml"));
    }
    Ok(dir)
}

pub fn dataset_remove(app: &AppHandle, id: &str) -> Result<(), String> {
    let id = safe_id(id)?;
    let root = packages_dir(app)?;
    for dir in [root.join("datasets").join(id), root.join("work").join(id)] {
        if dir.exists() {
            std::fs::remove_dir_all(&dir).map_err(|error| tr!("지울 수 없습니다 ({}): {error}", "Could not remove {}: {error}", dir.display()))?;
        }
    }
    Ok(())
}

fn copy_dir(from: &Path, to: &Path) -> Result<(), String> {
    std::fs::create_dir_all(to).map_err(|error| error.to_string())?;
    for entry in std::fs::read_dir(from).map_err(|error| error.to_string())?.flatten() {
        let path = entry.path();
        let target = to.join(entry.file_name());
        if path.is_dir() {
            copy_dir(&path, &target)?;
        } else {
            std::fs::copy(&path, &target).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// A bundled dataset (samples/datasets/<id>) copied to packages/work/<id>, its data.yaml pointing there.
/// Returns the data.yaml (or, for a classification set, the folder).
pub fn dataset_prepare(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    let id = safe_id(id)?;
    let source = resources_dir(app).join("samples").join("datasets").join(id);
    if !source.is_dir() {
        return Err(tr!("데이터셋이 없습니다: {id}", "There is no dataset {id}"));
    }
    let dir = packages_dir(app)?.join("work").join(id);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|error| error.to_string())?;
    }
    copy_dir(&source, &dir)?;
    let yaml = dir.join("data.yaml");
    let classify = dir.join("train").is_dir() && !dir.join("images").is_dir();
    if classify {
        return Ok(dir);
    }
    let text = std::fs::read_to_string(&yaml).map_err(|error| error.to_string())?;
    std::fs::write(&yaml, yaml_with_path(&text, &dir)).map_err(|error| error.to_string())?;
    Ok(yaml)
}

// ───────────────────────── jobs (python/yoloworks_worker.py: train, val, export)

fn job_event(app: &AppHandle, id: &str, mut event: Value) {
    if let Some(map) = event.as_object_mut() {
        map.insert("id".into(), Value::String(id.to_string()));
    }
    let _ = app.emit("job-event", event);
}

/// Starts a job: the worker reads it from a file and writes one JSON object per line
/// ({type: log | progress | epoch | result | error}); other output goes to the log.
pub fn job_start(app: AppHandle, id: String, mut job: Value, custom: Option<String>) -> Result<(), String> {
    safe_id(&id)?;
    let root = packages_dir(&app)?;
    let exe = python_exe(&root, custom.as_deref());
    if !exe.is_file() {
        return Err(tr!("Python이 설치되어 있지 않습니다", "Python is not installed"));
    }
    let worker = resources_dir(&app).join("python").join("yoloworks_worker.py");
    if !worker.is_file() {
        return Err(tr!("작업 프로그램이 없습니다: {}", "The worker is missing: {}", worker.display()));
    }
    for dir in ["runs", "models", "config", "jobs"] {
        std::fs::create_dir_all(root.join(dir)).map_err(|error| error.to_string())?;
    }
    if let Some(map) = job.as_object_mut() {
        map.insert("runs_dir".into(), json!(root.join("runs")));
        map.entry("models_dir").or_insert(json!(root.join("models")));
        if map.get("models_dir").is_some_and(Value::is_null) {
            map.insert("models_dir".into(), json!(root.join("models")));
        }
    }
    let file = root.join("jobs").join(format!("{id}.json"));
    std::fs::write(&file, serde_json::to_vec(&job).map_err(|error| error.to_string())?).map_err(|error| error.to_string())?;
    let mut command = python_command(&exe, &root);
    command.arg("-u").arg(&worker).arg(&file).current_dir(root.join("runs")).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|error| tr!("Python을 실행할 수 없습니다: {error}", "Python could not be started: {error}"))?;
    lock_jobs().push((id.clone(), child.id()));
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let err_app = app.clone();
    let err_id = id.clone();
    let tail: std::sync::Arc<Mutex<Vec<String>>> = std::sync::Arc::new(Mutex::new(Vec::new()));
    let err_tail = tail.clone();
    let err_thread = std::thread::spawn(move || {
        let Some(stderr) = stderr else { return };
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            let line = line.trim_end().to_string();
            if line.is_empty() {
                continue;
            }
            {
                let mut tail = err_tail.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                tail.push(line.clone());
                if tail.len() > 30 {
                    tail.remove(0);
                }
            }
            job_event(&err_app, &err_id, json!({ "type": "log", "text": line, "level": "info" }));
        }
    });
    std::thread::spawn(move || {
        let mut ended = false;
        if let Some(stdout) = stdout {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                match serde_json::from_str::<Value>(trimmed) {
                    Ok(event) if event.get("type").and_then(Value::as_str).is_some() => {
                        if matches!(event.get("type").and_then(Value::as_str), Some("result" | "error")) {
                            ended = true;
                        }
                        job_event(&app, &id, event);
                    }
                    _ => job_event(&app, &id, json!({ "type": "log", "text": trimmed, "level": "info" })),
                }
            }
        }
        let status = child.wait();
        let _ = err_thread.join();
        lock_jobs().retain(|(job, _)| job != &id);
        let _ = std::fs::remove_file(&file);
        let cancelled = {
            let mut list = CANCELLED_JOBS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            let found = list.iter().any(|job| job == &id);
            list.retain(|job| job != &id);
            found
        };
        if cancelled {
            job_event(&app, &id, json!({ "type": "cancelled" }));
        } else if !ended {
            let tail = tail.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).join("\n");
            let code = status.map(|s| s.to_string()).unwrap_or_else(|error| error.to_string());
            job_event(&app, &id, json!({ "type": "error", "message": tr!("작업이 끝나지 못했습니다 ({code})", "The job did not finish ({code})"), "detail": tail }));
        }
    });
    Ok(())
}

/// Python ready to run one of the program's own scripts (python/<script>), with the same environment as the
/// jobs. Errors when there is no Python yet (Settings › Packages installs it).
pub fn script_command(app: &AppHandle, script: &str, custom: Option<&str>) -> Result<Command, String> {
    let root = packages_dir(app)?;
    let exe = python_exe(&root, custom);
    if !exe.is_file() {
        return Err(tr!("Python이 설치되어 있지 않습니다", "Python is not installed"));
    }
    let path = resources_dir(app).join("python").join(script);
    if !path.is_file() {
        return Err(tr!("프로그램 파일이 없습니다: {}", "A program file is missing: {}", path.display()));
    }
    let mut command = python_command(&exe, &root);
    command.arg("-u").arg(path);
    Ok(command)
}

/// Keeps a helper process (the stream decoder) in the job list, so it stops with the program.
pub fn track_process(id: &str, pid: u32) {
    lock_jobs().push((id.to_string(), pid));
}

/// Takes a helper process off the job list (it ended).
pub fn untrack_process(id: &str) {
    lock_jobs().retain(|(job, _)| job != id);
}

fn lock_jobs() -> std::sync::MutexGuard<'static, Vec<(String, u32)>> {
    JOBS.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Stops a job: its process and the processes it started (data loader workers).
pub fn job_cancel(id: &str) {
    let pid = lock_jobs().iter().find(|(job, _)| job == id).map(|(_, pid)| *pid);
    let Some(pid) = pid else { return };
    CANCELLED_JOBS.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).push(id.to_string());
    kill_tree(pid);
}

/// Stops every job (the program is closing).
pub fn cancel_all_jobs() {
    let pids: Vec<u32> = lock_jobs().iter().map(|(_, pid)| *pid).collect();
    for pid in pids {
        kill_tree(pid);
    }
}

fn kill_tree(pid: u32) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let system = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
        let _ = Command::new(system.join("System32").join("taskkill.exe"))
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(0x0800_0000)
            .status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("pkill").args(["-TERM", "-P", &pid.to_string()]).status();
        let _ = Command::new("kill").args(["-TERM", &pid.to_string()]).status();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn yaml_path_is_replaced_or_added() {
        let dir = Path::new("/data/coco8");
        let text = "# comment\npath: . # here\ntrain: images/train\nnames:\n  0: person\n";
        let out = yaml_with_path(text, dir);
        assert!(out.contains("path: \"/data/coco8\"\ntrain: images/train"));
        assert_eq!(out.matches("path:").count(), 1);
        let added = yaml_with_path("train: a\n", dir);
        assert!(added.starts_with("path: \"/data/coco8\"\n"));
        // An indented key named path is not the dataset path.
        let nested = yaml_with_path("kpt:\n  path: x\n", dir);
        assert!(nested.starts_with("path: \"/data/coco8\"\nkpt:\n  path: x"));
    }

    #[test]
    fn ids_are_plain_names() {
        assert!(safe_id("yolo26n-seg").is_ok());
        assert!(safe_id("../x").is_err());
        assert!(safe_id("a/b").is_err());
        assert!(safe_id("").is_err());
    }

    #[test]
    fn platform_key_names_a_build() {
        let key = platform_key();
        assert!(["windows-", "linux-", "macos-"].iter().any(|prefix| key.starts_with(prefix)), "{key}");
    }

    #[test]
    fn unzip_strips_the_single_top_folder() {
        let dir = tempfile::tempdir().unwrap();
        let archive = dir.path().join("a.zip");
        {
            let file = std::fs::File::create(&archive).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            let options = zip::write::SimpleFileOptions::default();
            zip.add_directory("set/", options).unwrap();
            zip.start_file("set/images/a.jpg", options).unwrap();
            zip.write_all(b"x").unwrap();
            zip.start_file("set/labels/a.txt", options).unwrap();
            zip.write_all(b"0 0.5 0.5 0.1 0.1").unwrap();
            zip.finish().unwrap();
        }
        let target = dir.path().join("out");
        unzip(&archive, &target).unwrap();
        assert!(target.join("images").join("a.jpg").is_file());
        assert!(target.join("labels").join("a.txt").is_file());
    }
}
