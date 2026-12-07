//! External solver jobs for the FEM workbench (src/wb/fem-gaps.js): the page writes an input deck, this module
//! puts the deck files in a fresh folder under the temp directory, runs the program the user named (a path, or a
//! name found on PATH) there with a time limit, and hands back its output and the text files it wrote. Nothing is
//! downloaded or installed: when the program is not there, the call says so.

use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Largest output file read back (bytes); bigger ones are listed without their text.
const MAX_READ: u64 = 64 * 1024 * 1024;
/// Largest stdout / stderr kept (characters).
const MAX_LOG: usize = 200_000;

#[derive(Serialize)]
pub struct SolverFile {
    name: String,
    text: Option<String>,
    size: u64,
}

#[derive(Serialize)]
pub struct SolverRun {
    program: String,
    code: Option<i32>,
    timed_out: bool,
    stdout: String,
    stderr: String,
    files: Vec<SolverFile>,
    folder: String,
    seconds: f64,
}

/// A file name without folders (the page names deck files; they must stay in the job folder).
fn plain_name(name: &str) -> Option<String> {
    let base = Path::new(name).file_name()?.to_string_lossy().to_string();
    if base.is_empty() || base == "." || base == ".." {
        return None;
    }
    Some(base)
}

fn executable_names(name: &str) -> Vec<String> {
    let mut out = vec![name.to_string()];
    if cfg!(windows) && Path::new(name).extension().is_none() {
        for ext in ["exe", "cmd", "bat"] {
            out.push(format!("{name}.{ext}"));
        }
    }
    out
}

/// The program as a full path: the path itself when it is a file, else the first match on PATH.
pub fn find_program(program: &str) -> Option<PathBuf> {
    let program = program.trim().trim_matches('"');
    if program.is_empty() {
        return None;
    }
    let p = PathBuf::from(program);
    if p.components().count() > 1 || p.is_absolute() {
        for cand in executable_names(program) {
            let c = PathBuf::from(cand);
            if c.is_file() {
                return Some(c);
            }
        }
        return None;
    }
    let paths = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&paths) {
        for cand in executable_names(program) {
            let c = dir.join(cand);
            if c.is_file() {
                return Some(c);
            }
        }
    }
    None
}

/// Splits an argument line at spaces, keeping "quoted parts" together.
pub fn split_args(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    let mut any = false;
    for ch in line.chars() {
        match ch {
            '"' => {
                quoted = !quoted;
                any = true;
            }
            c if c.is_whitespace() && !quoted => {
                if any {
                    out.push(std::mem::take(&mut cur));
                    any = false;
                }
            }
            c => {
                cur.push(c);
                any = true;
            }
        }
    }
    if any {
        out.push(cur);
    }
    out
}

fn job_folder() -> Result<PathBuf, String> {
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("myopencad-solver-{}-{}", std::process::id(), stamp));
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    Ok(dir)
}

fn clip(mut s: String) -> String {
    if s.len() > MAX_LOG {
        let mut cut = s.len() - MAX_LOG;
        while !s.is_char_boundary(cut) {
            cut += 1;
        }
        s = format!("…\n{}", &s[cut..]);
    }
    s
}

/// Runs a job: writes `files` ([name, text]) to a new folder, runs `program args` there for at most
/// `timeout_secs`, and reads back every file the program wrote. The folder is removed unless `keep_folder`.
pub fn run_job(program: &str, args: &str, files: &[(String, String)], timeout_secs: u64, keep_folder: bool) -> Result<SolverRun, String> {
    let exe = find_program(program).ok_or_else(|| format!("solver.notFound: {program}"))?;
    let dir = job_folder()?;
    let mut inputs = Vec::new();
    for (name, text) in files {
        let n = plain_name(name).ok_or_else(|| format!("solver.badName: {name}"))?;
        std::fs::write(dir.join(&n), text).map_err(|e| format!("{n}: {e}"))?;
        inputs.push(n);
    }
    let started = Instant::now();
    let mut cmd = Command::new(&exe);
    cmd.args(split_args(args)).current_dir(&dir).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    // A solver from Settings › Packages may need to be told where its own files are (packages.rs).
    if let Some((name, value)) = crate::packages::solver_env(&exe) {
        cmd.env(name, value);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().map_err(|e| format!("solver.start: {}: {e}", exe.display()))?;
    let mut out_pipe = child.stdout.take();
    let mut err_pipe = child.stderr.take();
    let out_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(p) = out_pipe.as_mut() {
            let _ = p.read_to_end(&mut buf);
        }
        buf
    });
    let err_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(p) = err_pipe.as_mut() {
            let _ = p.read_to_end(&mut buf);
        }
        buf
    });
    let limit = Duration::from_secs(timeout_secs.clamp(1, 24 * 3600));
    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break Some(s),
            Ok(None) => {
                if started.elapsed() > limit {
                    let _ = child.kill();
                    timed_out = true;
                    break child.wait().ok();
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(_) => break None,
        }
    };
    let stdout = clip(String::from_utf8_lossy(&out_thread.join().unwrap_or_default()).to_string());
    let stderr = clip(String::from_utf8_lossy(&err_thread.join().unwrap_or_default()).to_string());
    let mut written = Vec::new();
    if let Ok(list) = std::fs::read_dir(&dir) {
        for entry in list.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if inputs.contains(&name) {
                continue;
            }
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            let text = if size <= MAX_READ { std::fs::read(&path).ok().map(|b| String::from_utf8_lossy(&b).to_string()) } else { None };
            written.push(SolverFile { name, text, size });
        }
    }
    written.sort_by(|a, b| a.name.cmp(&b.name));
    let folder = dir.display().to_string();
    if !keep_folder {
        let _ = std::fs::remove_dir_all(&dir);
    }
    Ok(SolverRun {
        program: exe.display().to_string(),
        code: status.and_then(|s| s.code()),
        timed_out,
        stdout,
        stderr,
        files: written,
        folder,
        seconds: started.elapsed().as_secs_f64(),
    })
}

/// The full path of a solver program (a path or a name on PATH), or null when it is not there.
#[tauri::command]
pub fn fem_find_program(program: String) -> Option<String> {
    find_program(&program).map(|p| p.display().to_string())
}

/// Runs a solver job (see run_job) off the UI thread.
#[tauri::command]
pub async fn fem_run_solver(program: String, args: String, files: Vec<(String, String)>, timeout: Option<u64>, keep: Option<bool>) -> Result<SolverRun, String> {
    tauri::async_runtime::spawn_blocking(move || run_job(&program, &args, &files, timeout.unwrap_or(600), keep.unwrap_or(false)))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_quoted_arguments() {
        assert_eq!(split_args(r#"-i job "a b" c"#), vec!["-i", "job", "a b", "c"]);
        assert_eq!(split_args("   "), Vec::<String>::new());
        assert_eq!(split_args(r#""""#), vec![""]);
    }

    #[test]
    fn plain_names_only() {
        assert_eq!(plain_name("../x/job.inp").as_deref(), Some("job.inp"));
        assert_eq!(plain_name(".."), None);
    }

    #[test]
    fn missing_program_is_reported() {
        assert!(find_program("no-such-solver-program-xyz").is_none());
        let err = run_job("no-such-solver-program-xyz", "", &[], 1, false).err().unwrap();
        assert!(err.starts_with("solver.notFound"));
    }
}
