// The debugger: GDB, run on a build of the program made for debugging. This side only starts it and
// carries lines both ways; what they mean is the page's business (src/debug/session.js). The page
// sends commands with debug_send, and every line GDB prints reaches it as a "debug-line" event.
//
// GDB speaks on its standard output, so the program under it must not print there: a small source
// file linked into the debug build sends its output to a file, which is followed here and reaches
// the page like the output of a normal run.
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{ChildStdin, Command};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::json;
use tauri::{AppHandle, Emitter};

/// Where the page's commands go while a debugger runs.
pub type Input = Arc<Mutex<Option<ChildStdin>>>;

const OUTPUT_FILE: &str = "debug-output.txt";
const OUTPUT_VARIABLE: &str = "MLS_DEBUG_OUTPUT";

/// Added to the generated project for a debug build only, without changing it.
const CMAKE: &str = r#"# My LVGL Studio, debug build: no optimization, also in LVGL, and the output goes to a file.
function(mls_debug_build)
  target_sources(app PRIVATE "${MLS_DEBUG_OUTPUT_SOURCE}")
  set_target_properties(lvgl PROPERTIES COMPILE_OPTIONS "-O0;-g;-w")
endfunction()
cmake_language(DEFER CALL mls_debug_build)
"#;

const OUTPUT_SOURCE: &str = r#"/* My LVGL Studio, debug build: what the program prints goes to a file, not to the debugger. */
#include <stdio.h>
#include <stdlib.h>

__attribute__((constructor)) static void mls_debug_output(void)
{
    const char * file = getenv("MLS_DEBUG_OUTPUT");
    if(file == NULL) return;
    if(freopen(file, "a", stdout)) setvbuf(stdout, NULL, _IONBF, 0);
    if(freopen(file, "a", stderr)) setvbuf(stderr, NULL, _IONBF, 0);
}
"#;

/// Writes the two files above into `base` and returns what CMake is told about them.
pub fn cmake_arguments(base: &Path) -> Result<Vec<String>, String> {
    let files = [("debug-build.cmake".to_string(), CMAKE.to_string()), ("debug_output.c".to_string(), OUTPUT_SOURCE.to_string())].into();
    crate::write_tree(base, &files)?;
    let place = |name: &str| base.join(name).to_string_lossy().replace('\\', "/");
    Ok(vec![
        "-DCMAKE_BUILD_TYPE=Debug".into(),
        format!("-DCMAKE_PROJECT_INCLUDE={}", place("debug-build.cmake")),
        format!("-DMLS_DEBUG_OUTPUT_SOURCE={}", place("debug_output.c")),
    ])
}

/// The command that starts GDB on the program in `build`. It runs in that folder and knows the
/// program by its bare name: a path with letters outside the system's code page cannot get in the way.
pub fn command(build: &Path, program: &str) -> Result<Command, String> {
    std::fs::write(build.join(OUTPUT_FILE), "").map_err(|e| e.to_string())?;
    let mut cmd = if cfg!(windows) {
        let home = crate::toolchain::debugger_dir();
        let mut cmd = crate::native::command(&home.join("bin").join("gdb.exe").to_string_lossy());
        cmd.env("PYTHONHOME", &home);
        cmd
    } else {
        crate::native::command("gdb")
    };
    cmd.current_dir(build)
        .env("PYTHONDONTWRITEBYTECODE", "1")
        .env(OUTPUT_VARIABLE, OUTPUT_FILE)
        .args(["-nx", "-q", "--interpreter=mi3", program]);
    Ok(cmd)
}

/// Passes GDB's lines on. Bytes that are not UTF-8 never end it.
pub fn listen<R: Read + Send + 'static>(app: AppHandle, reader: R) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let mut reader = BufReader::new(reader);
        let mut line = Vec::new();
        while reader.read_until(b'\n', &mut line).is_ok_and(|count| count > 0) {
            let _ = app.emit("debug-line", String::from_utf8_lossy(&line).trim_end_matches(['\r', '\n']));
            line.clear();
        }
    })
}

/// Follows the program's output file until `ended`, then gives what is left.
pub fn follow_output(app: AppHandle, build: PathBuf, ended: Arc<AtomicBool>) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let mut tail = Tail::new(build.join(OUTPUT_FILE));
        loop {
            let last = ended.load(Ordering::SeqCst);
            for line in tail.lines(last) {
                crate::native::emit_line(&app, "app", &line);
            }
            if last {
                return;
            }
            std::thread::sleep(Duration::from_millis(60));
        }
    })
}

/// The lines added to a file since the last look.
struct Tail {
    path: PathBuf,
    position: u64,
    rest: Vec<u8>,
}

impl Tail {
    fn new(path: PathBuf) -> Self {
        Tail { path, position: 0, rest: Vec::new() }
    }

    /// Complete lines; with `all`, also a last one that has no end.
    fn lines(&mut self, all: bool) -> Vec<String> {
        if let Ok(mut file) = std::fs::File::open(&self.path) {
            if file.seek(SeekFrom::Start(self.position)).is_ok() {
                self.position += file.read_to_end(&mut self.rest).unwrap_or(0) as u64;
            }
        }
        let end = if all { self.rest.len() } else { self.rest.iter().rposition(|byte| *byte == b'\n').map_or(0, |at| at + 1) };
        let text: Vec<u8> = self.rest.drain(..end).collect();
        String::from_utf8_lossy(&text).lines().map(str::to_string).collect()
    }
}

/// What the page needs to know to begin: GDB is there and listens.
pub fn announce(app: &AppHandle, version: &str) {
    let _ = app.emit("debug-ready", json!({ "version": version }));
}

pub fn send(input: &Input, line: &str) -> Result<(), String> {
    if line.contains(['\n', '\r']) {
        return Err("one command at a time".into());
    }
    let mut slot = input.lock().unwrap_or_else(|e| e.into_inner());
    let stdin = slot.as_mut().ok_or("the debugger is not running")?;
    stdin.write_all(format!("{line}\n").as_bytes()).and_then(|()| stdin.flush()).map_err(|e| e.to_string())
}

/// A source file that is not in the editor by itself: one of the LVGL version being debugged.
#[tauri::command(async)]
pub fn debug_source(version: String, path: String) -> Result<String, String> {
    let file = crate::lvgl::version_dir(&version)?.join(crate::safe_relative(&path)?);
    let bytes = std::fs::read(file).map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&bytes).replace("\r\n", "\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_arrives_by_whole_lines_and_the_rest_at_the_end() {
        let path = std::env::temp_dir().join(format!("mls-tail-{}.txt", std::process::id()));
        std::fs::write(&path, "one\r\ntw").unwrap();
        let mut tail = Tail::new(path.clone());
        assert_eq!(tail.lines(false), ["one"]);
        assert!(tail.lines(false).is_empty());
        std::fs::OpenOptions::new().append(true).open(&path).unwrap().write_all("o\n한글".as_bytes()).unwrap();
        assert_eq!(tail.lines(false), ["two"]);
        assert_eq!(tail.lines(true), ["한글"]);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_command_is_one_line_and_needs_a_debugger() {
        let input = Input::default();
        assert!(send(&input, "-exec-run\n-gdb-exit").unwrap_err().contains("one command"));
        assert!(send(&input, "-exec-run").unwrap_err().contains("not running"));
    }
}
