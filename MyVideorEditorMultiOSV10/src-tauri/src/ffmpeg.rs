//! The FFmpeg engine of the converter, the recorder's direct capture, the capture tool and the disc
//! burner. FFmpeg is not part of the installer: it is looked for in the settings, the app's data folder
//! (downloaded there when the user agrees), the PATH and the usual places. The page builds the argument
//! lists (src/convert/args.js); nothing goes through a shell.
use crate::tr;
use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, LazyLock, Mutex};

const EXE: &str = if cfg!(windows) { ".exe" } else { "" };

/// A command that never opens a console window.
pub fn quiet(program: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    command
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub path: Option<PathBuf>,
    pub probe: Option<PathBuf>,
    pub version: String,
    /// settings · download · system
    pub source: String,
    pub encoders: Vec<String>,
}

/// Every place FFmpeg may be, best first, with where it came from.
fn candidates(custom: &str, data: &Path) -> Vec<(PathBuf, &'static str)> {
    let name = format!("ffmpeg{EXE}");
    let mut out = Vec::new();
    if !custom.trim().is_empty() {
        let path = PathBuf::from(custom.trim());
        out.push((if path.is_dir() { path.join(&name) } else { path }, "settings"));
    }
    out.push((data.join("ffmpeg").join(&name), "download"));
    if let Some(paths) = std::env::var_os("PATH") {
        out.extend(std::env::split_paths(&paths).map(|dir| (dir.join(&name), "system")));
    }
    let usual: &[&str] = if cfg!(windows) {
        &["C:\\ProgramData\\chocolatey\\bin", "C:\\ffmpeg\\bin", "C:\\Program Files\\ffmpeg\\bin"]
    } else {
        &["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/snap/bin"]
    };
    out.extend(usual.iter().map(|dir| (Path::new(dir).join(&name), "system")));
    out
}

pub fn locate(custom: &str, data: &Path) -> Option<(PathBuf, &'static str)> {
    candidates(custom, data).into_iter().find(|(path, _)| path.is_file())
}

/// ffprobe beside ffmpeg, or the one on the PATH.
pub fn probe_of(ffmpeg: &Path) -> Option<PathBuf> {
    let name = format!("ffprobe{EXE}");
    let beside = ffmpeg.with_file_name(&name);
    if beside.is_file() {
        return Some(beside);
    }
    std::env::split_paths(&std::env::var_os("PATH")?).map(|dir| dir.join(&name)).find(|path| path.is_file())
}

pub fn missing() -> String {
    tr!("FFmpeg 엔진이 없습니다. 설정 › 변환 엔진에서 받거나 위치를 지정하십시오.", "The FFmpeg engine is missing. Download it or set its place in Settings › Conversion engine.")
}

pub fn info(custom: &str, data: &Path) -> Info {
    let Some((path, source)) = locate(custom, data) else { return Info::default() };
    let text = |args: &[&str]| quiet(&path).args(args).stdin(Stdio::null()).output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
    let version = text(&["-hide_banner", "-version"]).lines().next().and_then(|l| l.strip_prefix("ffmpeg version ")).and_then(|l| l.split_whitespace().next()).unwrap_or("").to_string();
    if version.is_empty() {
        return Info::default();
    }
    Info { probe: probe_of(&path), path: Some(path.clone()), version, source: source.into(), encoders: parse_encoders(&text(&["-hide_banner", "-encoders"])) }
}

/// The names in `ffmpeg -encoders`: lines like " V....D libx264  …" after the dashes.
pub fn parse_encoders(text: &str) -> Vec<String> {
    text.lines()
        .skip_while(|line| !line.trim_start().starts_with("------"))
        .skip(1)
        .filter_map(|line| line.split_whitespace().nth(1).map(str::to_string))
        .collect()
}

// ───────────────────────── jobs

struct Job {
    child: Mutex<Child>,
    stdin: Mutex<Option<ChildStdin>>,
    stopped: std::sync::atomic::AtomicBool,
}

static JOBS: LazyLock<Mutex<HashMap<String, Arc<Job>>>> = LazyLock::new(Default::default);

fn jobs() -> std::sync::MutexGuard<'static, HashMap<String, Arc<Job>>> {
    JOBS.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub job: String,
    /// Seconds of output written so far.
    pub seconds: f64,
    pub frame: u64,
    pub fps: f64,
    pub speed: f64,
    pub size: u64,
    pub done: bool,
}

/// One `key=value` line of `-progress pipe:1`; true when a block is complete.
pub fn progress_line(progress: &mut Progress, line: &str) -> bool {
    let Some((key, value)) = line.trim().split_once('=') else { return false };
    let value = value.trim();
    match key {
        "out_time_us" | "out_time_ms" => {
            if let Ok(us) = value.parse::<f64>() {
                progress.seconds = (us / 1e6).max(0.0);
            }
        }
        "frame" => progress.frame = value.parse().unwrap_or(progress.frame),
        "fps" => progress.fps = value.parse().unwrap_or(progress.fps),
        "total_size" => progress.size = value.parse().unwrap_or(progress.size),
        "speed" => progress.speed = value.trim_end_matches('x').parse().unwrap_or(progress.speed),
        "progress" => {
            progress.done = value == "end";
            return true;
        }
        _ => {}
    }
    false
}

#[derive(Debug, Default, Serialize)]
pub struct Outcome {
    pub log: String,
    pub stopped: bool,
}

/// Runs FFmpeg with `args` and reports its progress; the log's last lines come back, as the error when
/// it failed. `stop` ends it early.
pub fn run(ffmpeg: &Path, job: &str, args: &[String], mut report: impl FnMut(&Progress)) -> Result<Outcome, String> {
    let mut child = quiet(ffmpeg)
        .args(["-hide_banner", "-nostats", "-progress", "pipe:1", "-y"])
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| tr!("FFmpeg를 실행할 수 없습니다: {error}", "FFmpeg could not be started: {error}"))?;
    let stdout = child.stdout.take().ok_or("stdout")?;
    let stderr = child.stderr.take().ok_or("stderr")?;
    let stdin = child.stdin.take();
    let entry = Arc::new(Job { child: Mutex::new(child), stdin: Mutex::new(stdin), stopped: false.into() });
    jobs().insert(job.to_string(), entry.clone());
    let log = std::thread::spawn(move || {
        let mut tail = std::collections::VecDeque::new();
        let mut reader = BufReader::new(stderr);
        let mut line = Vec::new();
        while reader.read_until(b'\n', &mut line).is_ok_and(|n| n > 0) {
            if tail.len() == 20_000 {
                tail.pop_front();
            }
            tail.push_back(String::from_utf8_lossy(&line).trim_end().to_string());
            line.clear();
        }
        tail.into_iter().collect::<Vec<_>>().join("\n")
    });
    let mut progress = Progress { job: job.to_string(), ..Default::default() };
    for line in BufReader::new(stdout).lines().map_while(Result::ok) {
        if progress_line(&mut progress, &line) {
            report(&progress);
        }
    }
    let status = entry.child.lock().unwrap_or_else(|p| p.into_inner()).wait();
    jobs().remove(job);
    let log = log.join().unwrap_or_default();
    let stopped = entry.stopped.load(std::sync::atomic::Ordering::SeqCst);
    match status {
        Ok(status) if status.success() || stopped => Ok(Outcome { log, stopped }),
        Ok(_) => Err(log.lines().rev().take(12).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n")),
        Err(error) => Err(error.to_string()),
    }
}

/// Hands bytes to a job that reads its standard input (a live stream); none closes the input.
pub fn feed(job: &str, bytes: &[u8]) -> Result<(), String> {
    let entry = jobs().get(job).cloned().ok_or("no such job")?;
    let mut stdin = entry.stdin.lock().unwrap_or_else(|p| p.into_inner());
    if bytes.is_empty() {
        *stdin = None;
        return Ok(());
    }
    stdin.as_mut().ok_or("the input is closed")?.write_all(bytes).map_err(|error| error.to_string())
}

/// Ends a job: `finish` asks FFmpeg to close the file properly (a recording), otherwise it is killed.
pub fn stop(job: &str, finish: bool) -> bool {
    let Some(entry) = jobs().get(job).cloned() else { return false };
    entry.stopped.store(true, std::sync::atomic::Ordering::SeqCst);
    let asked = finish && entry.stdin.lock().unwrap_or_else(|p| p.into_inner()).as_mut().is_some_and(|stdin| stdin.write_all(b"q\n").and_then(|()| stdin.flush()).is_ok());
    if !asked {
        let _ = entry.child.lock().unwrap_or_else(|p| p.into_inner()).kill();
    }
    true
}

/// Ends everything (the app closes).
pub fn stop_all() {
    let names: Vec<String> = jobs().keys().cloned().collect();
    for name in names {
        stop(&name, false);
    }
}

/// ffprobe's JSON about a file (format, streams, chapters).
pub fn probe(ffmpeg: &Path, file: &Path) -> Result<String, String> {
    let program = probe_of(ffmpeg).ok_or_else(missing)?;
    let output = quiet(program)
        .args(["-v", "error", "-of", "json", "-show_format", "-show_streams", "-show_chapters"])
        .arg(file)
        .stdin(Stdio::null())
        .output()
        .map_err(|error| error.to_string())?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}

// ───────────────────────── capture devices

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Device {
    pub name: String,
    /// What FFmpeg takes as its input.
    pub id: String,
    /// video · audio
    pub kind: String,
}

/// DirectShow's list: `[dshow @ …] "USB Video" (video)`.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn parse_dshow(log: &str) -> Vec<Device> {
    let mut out = Vec::new();
    for line in log.lines().filter(|line| !line.contains("Alternative name")) {
        let mut parts = line.splitn(3, '"').skip(1);
        let (Some(name), Some(rest)) = (parts.next(), parts.next()) else { continue };
        for kind in ["video", "audio"] {
            if rest.contains(kind) {
                out.push(Device { name: name.into(), id: name.into(), kind: kind.into() });
            }
        }
    }
    out
}

/// AVFoundation's list: a "video devices:" part and an "audio devices:" part with `[0] Name`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn parse_avfoundation(log: &str) -> Vec<Device> {
    let mut kind = "";
    let mut out = Vec::new();
    for line in log.lines() {
        if line.contains("video devices:") {
            kind = "video";
        } else if line.contains("audio devices:") {
            kind = "audio";
        } else if let Some(at) = line.rfind("] ").filter(|_| !kind.is_empty()) {
            let id: String = line[..at].rsplit('[').next().unwrap_or("").into();
            if id.chars().all(|c| c.is_ascii_digit()) && !id.is_empty() {
                out.push(Device { name: line[at + 2..].trim().into(), id, kind: kind.into() });
            }
        }
    }
    out
}

#[cfg(any(windows, target_os = "macos"))]
pub fn devices(ffmpeg: &Path) -> Vec<Device> {
    let log = |args: &[&str]| quiet(ffmpeg).args(["-hide_banner"]).args(args).stdin(Stdio::null()).output().map(|o| String::from_utf8_lossy(&o.stderr).into_owned()).unwrap_or_default();
    if cfg!(windows) {
        parse_dshow(&log(&["-list_devices", "true", "-f", "dshow", "-i", "dummy"]))
    } else {
        parse_avfoundation(&log(&["-f", "avfoundation", "-list_devices", "true", "-i", ""]))
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn devices(_ffmpeg: &Path) -> Vec<Device> {
    let mut out = Vec::new();
    for n in 0..16 {
        let path = format!("/dev/video{n}");
        if Path::new(&path).exists() {
            let name = std::fs::read_to_string(format!("/sys/class/video4linux/video{n}/name")).map(|s| s.trim().to_string()).unwrap_or_else(|_| path.clone());
            out.push(Device { name, id: path, kind: "video".into() });
        }
    }
    if let Ok(output) = quiet("pactl").args(["list", "short", "sources"]).output() {
        for line in String::from_utf8_lossy(&output.stdout).lines() {
            if let Some(name) = line.split('\t').nth(1) {
                out.push(Device { name: name.into(), id: name.into(), kind: "audio".into() });
            }
        }
    }
    out
}

// ───────────────────────── download

type Part = (&'static str, Option<&'static str>);

/// Where a build for this computer comes from: archives, each with its checksum list.
fn source() -> &'static [Part] {
    const SUMS: Option<&str> = Some("https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/checksums.sha256");
    if cfg!(all(windows, target_arch = "aarch64")) {
        &[("https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-winarm64-gpl.zip", SUMS)]
    } else if cfg!(windows) {
        &[("https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip", Some("https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip.sha256"))]
    } else if cfg!(target_os = "macos") {
        &[("https://evermeet.cx/ffmpeg/getrelease/ffmpeg/zip", None), ("https://evermeet.cx/ffmpeg/getrelease/ffprobe/zip", None)]
    } else if cfg!(target_arch = "aarch64") {
        &[("https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linuxarm64-gpl.tar.xz", SUMS)]
    } else {
        &[("https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz", SUMS)]
    }
}

/// The SHA-256 of a file by the system's own tool.
fn sha256(file: &Path) -> Option<String> {
    let output = if cfg!(windows) {
        quiet("certutil").arg("-hashfile").arg(file).arg("SHA256").output()
    } else if cfg!(target_os = "macos") {
        quiet("shasum").args(["-a", "256"]).arg(file).output()
    } else {
        quiet("sha256sum").arg(file).output()
    }
    .ok()?;
    find_hash(&String::from_utf8_lossy(&output.stdout))
}

/// The first 64-digit hexadecimal word of a text.
pub fn find_hash(text: &str) -> Option<String> {
    text.split_whitespace().map(|word| word.trim_start_matches('\\')).find(|word| word.len() == 64 && word.chars().all(|c| c.is_ascii_hexdigit())).map(str::to_lowercase)
}

/// The hash of `name` in a checksum list (or the only hash of a one-line list).
pub fn listed_hash(list: &str, name: &str) -> Option<String> {
    let lines: Vec<&str> = list.lines().filter(|l| !l.trim().is_empty()).collect();
    let named = lines.iter().find(|line| line.split_whitespace().last().is_some_and(|word| word.trim_start_matches('*') == name)).and_then(|line| find_hash(line));
    named.or_else(|| if lines.len() == 1 { find_hash(list) } else { None })
}

fn find_file(dir: &Path, name: &str) -> Option<PathBuf> {
    let entries: Vec<_> = std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).collect();
    entries.iter().find(|p| p.is_file() && p.file_name().is_some_and(|n| n == name)).cloned().or_else(|| entries.iter().filter(|p| p.is_dir()).find_map(|p| find_file(p, name)))
}

/// Downloads FFmpeg into the app's data folder (`done`, `total` in bytes).
pub fn download(data: &Path, mut progress: impl FnMut(u64, u64)) -> Result<PathBuf, String> {
    let work = data.join("ffmpeg-download");
    let _ = std::fs::remove_dir_all(&work);
    let result = fetch(data, &work, &mut progress).map_err(|text| tr!("FFmpeg를 받지 못했습니다: {text}", "FFmpeg could not be downloaded: {text}"));
    let _ = std::fs::remove_dir_all(&work);
    result
}

fn fetch(data: &Path, work: &Path, progress: &mut impl FnMut(u64, u64)) -> Result<PathBuf, String> {
    let text = |error: std::io::Error| error.to_string();
    std::fs::create_dir_all(work).map_err(text)?;
    for (n, (url, checksums)) in source().iter().enumerate() {
        let archive = work.join(format!("part{n}.{}", if url.ends_with(".tar.xz") { "tar.xz" } else { "zip" }));
        let heads = quiet("curl").args(["-sIL", "--max-time", "30", url]).output().map_err(text)?;
        let total = String::from_utf8_lossy(&heads.stdout).lines().filter_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").and_then(|v| v.trim().parse::<u64>().ok())).next_back().unwrap_or(0);
        let mut child = quiet("curl").args(["-fsSL", "--retry", "2", "-o"]).arg(&archive).arg(url).stdin(Stdio::null()).stderr(Stdio::piped()).spawn().map_err(text)?;
        let status = loop {
            let size = archive.metadata().map(|m| m.len()).unwrap_or(0);
            progress(size, total.max(size));
            if let Some(status) = child.try_wait().map_err(text)? {
                break status;
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        };
        if !status.success() {
            let mut reason = String::new();
            let _ = child.stderr.take().map(|mut e| e.read_to_string(&mut reason));
            return Err(reason.trim().to_string());
        }
        if let Some(list) = checksums {
            let list = quiet("curl").args(["-fsSL", "--max-time", "30", list]).output().map_err(text)?;
            let wanted = listed_hash(&String::from_utf8_lossy(&list.stdout), url.rsplit('/').next().unwrap_or(""));
            if wanted.is_none() || wanted != sha256(&archive) {
                return Err(tr!("체크섬이 맞지 않습니다", "the checksum does not match"));
            }
        }
        // Windows' own tar also reads zip files; macOS' does too.
        let tar = if cfg!(windows) { PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into())).join("System32").join("tar.exe") } else { "tar".into() };
        let output = quiet(tar).arg("-xf").arg(&archive).arg("-C").arg(work).output().map_err(text)?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }
        let _ = std::fs::remove_file(&archive);
    }
    let dir = data.join("ffmpeg");
    std::fs::create_dir_all(&dir).map_err(text)?;
    for name in ["ffmpeg", "ffprobe"] {
        let file = format!("{name}{EXE}");
        let found = find_file(work, &file).ok_or_else(|| tr!("{file} 파일이 없습니다", "{file} is not in the archive"))?;
        let target = dir.join(&file);
        let _ = std::fs::remove_file(&target);
        std::fs::rename(&found, &target).map_err(text)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o755));
        }
    }
    Ok(dir.join(format!("ffmpeg{EXE}")))
}

pub fn remove_download(data: &Path) {
    let _ = std::fs::remove_dir_all(data.join("ffmpeg"));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_blocks_are_read() {
        let mut p = Progress::default();
        for line in ["frame=120", "fps=59.9", "total_size=2048", "out_time_us=4000000", "speed=2.5x"] {
            assert!(!progress_line(&mut p, line));
        }
        assert!(progress_line(&mut p, "progress=continue"));
        assert_eq!((p.frame, p.seconds, p.size, p.speed, p.done), (120, 4.0, 2048, 2.5, false));
        assert!(!progress_line(&mut p, "out_time_us=N/A") && p.seconds == 4.0);
        assert!(progress_line(&mut p, "progress=end") && p.done);
    }

    #[test]
    fn encoder_list_is_read() {
        let text = "Encoders:\n V..... = Video\n ------\n V....D libx264              H.264\n A....D aac                  AAC\n";
        assert_eq!(parse_encoders(text), ["libx264", "aac"]);
    }

    #[test]
    fn device_lists_are_read() {
        let dshow = "[in#0 @ 1] \"USB Capture\" (video)\n[in#0 @ 1]   Alternative name \"@device_pnp\"\n[in#0 @ 1] \"Line In\" (audio)\n[in#0 @ 1] \"Combo\" (audio, video)";
        let list = parse_dshow(dshow);
        assert_eq!(list.len(), 4);
        assert_eq!(list[0], Device { name: "USB Capture".into(), id: "USB Capture".into(), kind: "video".into() });
        let av = "[AVFoundation indev @ 1] AVFoundation video devices:\n[AVFoundation indev @ 1] [0] Camera\n[AVFoundation indev @ 1] AVFoundation audio devices:\n[AVFoundation indev @ 1] [0] Microphone";
        assert_eq!(parse_avfoundation(av), [Device { name: "Camera".into(), id: "0".into(), kind: "video".into() }, Device { name: "Microphone".into(), id: "0".into(), kind: "audio".into() }]);
    }

    #[test]
    fn checksums_are_found() {
        let hash = "a".repeat(64);
        assert_eq!(listed_hash(&format!("{}  other.zip\n{hash}  file.zip\n", "b".repeat(64)), "file.zip"), Some(hash.clone()));
        assert_eq!(listed_hash(&hash, "file.zip"), Some(hash.clone()));
        assert_eq!(listed_hash(&format!("{}  a.zip\n{}  b.zip\n", "b".repeat(64), "c".repeat(64)), "file.zip"), None);
    }

    #[test]
    fn a_real_run_reports_and_stops() {
        let Some((ffmpeg, _)) = locate("", Path::new("none")) else { return };
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("a.mp4").to_string_lossy().into_owned();
        let args = |seconds: &str, extra: &[&str]| -> Vec<String> { extra.iter().copied().chain(["-f", "lavfi", "-i"]).map(String::from).chain([format!("testsrc=d={seconds}:s=160x120:r=10"), out.clone()]).collect() };
        let mut last = Progress::default();
        run(&ffmpeg, "t1", &args("2", &[]), |p| last = p.clone()).unwrap();
        assert!(last.done && last.frame == 20, "{last:?}");
        assert!(probe(&ffmpeg, Path::new(&out)).unwrap().contains("\"width\": 160"));
        assert!(run(&ffmpeg, "t2", &["-i".into(), "no-such-file.mp4".into(), out.clone()], |_| {}).unwrap_err().contains("no-such-file"));
        let waiter = std::thread::spawn({
            let (ffmpeg, args) = (ffmpeg.clone(), args("60", &["-re"]));
            move || run(&ffmpeg, "t3", &args, |_| {})
        });
        std::thread::sleep(std::time::Duration::from_millis(1500));
        assert!(stop("t3", true));
        assert!(waiter.join().unwrap().unwrap().stopped);
    }
}
