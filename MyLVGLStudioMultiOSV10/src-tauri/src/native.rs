// The native run: writes the generated project into a per-version folder, builds it with
// CMake + Ninja + gcc against the installed LVGL, and starts it. All output reaches the page
// as "native-log" events and the end as "native-exit". The build folder is kept, so only the
// first run of a version compiles LVGL itself.
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub struct NativeState {
    child: Arc<Mutex<Option<Child>>>,
    stopped: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
    debugger: crate::debug::Input,
}

impl NativeState {
    fn handles(&self) -> NativeHandles {
        NativeHandles { child: self.child.clone(), stopped: self.stopped.clone(), debugger: self.debugger.clone() }
    }
}

/// Windows builds with the app's private compiler and nothing else on PATH but Windows itself:
/// another toolchain's make, gcc or DLLs must not win. Elsewhere the system's tools are used.
fn tool_path() -> String {
    let current = std::env::var("PATH").unwrap_or_default();
    if cfg!(windows) {
        let system = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let mut dirs: Vec<String> = crate::toolchain::path_dirs().iter().map(|dir| dir.display().to_string()).collect();
        dirs.push(format!("{system}\\System32"));
        dirs.push(system);
        return dirs.join(";");
    }
    current
}

pub(crate) fn command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    cmd.env("PATH", tool_path());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn probe(program: &str, arg: &str) -> Option<String> {
    let output = command(program).arg(arg).stdin(Stdio::null()).output().ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8_lossy(&output.stdout).lines().next().map(|line| line.trim().to_string())
}

/// Looks for SDL2 the way the build will: through the compiler's own search path.
fn has_sdl() -> bool {
    let Ok(dir) = tempdir() else { return false };
    let source = dir.join("sdl_probe.c");
    if std::fs::write(&source, "#include <SDL2/SDL.h>\nint main(void){return 0;}\n").is_err() {
        return false;
    }
    let ok = command("gcc").arg("-E").arg(&source).stdout(Stdio::null()).stderr(Stdio::null()).status().map(|s| s.success()).unwrap_or(false);
    let _ = std::fs::remove_file(&source);
    ok
}

fn tempdir() -> Result<PathBuf, String> {
    let dir = crate::data_dir().join("native");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// `local`: the tools are the app's own and can be installed without asking (Windows).
/// There nothing is run to find out: the private folder is complete or it is not.
#[tauri::command(async)]
pub fn native_check() -> Value {
    if cfg!(windows) {
        use crate::toolchain::{debugger_ready, ready, CMAKE_VERSION, GCC_VERSION, GDB_VERSION, NINJA_VERSION};
        let installed = ready();
        let version = |name: &str, number: &str| installed.then(|| format!("{name} {number}"));
        return json!({
            "local": true,
            "gcc": version("gcc", GCC_VERSION),
            "cmake": version("cmake", CMAKE_VERSION),
            "ninja": version("ninja", NINJA_VERSION),
            "sdl": installed,
            "gdb": debugger_ready().then(|| format!("gdb {GDB_VERSION}")),
        });
    }
    json!({
        "local": false,
        "gcc": probe("gcc", "--version"),
        "cmake": probe("cmake", "--version"),
        "ninja": probe("ninja", "--version"),
        "sdl": has_sdl(),
        "gdb": probe("gdb", "--version"),
    })
}

fn slash(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

pub(crate) fn emit_line(app: &AppHandle, stream: &str, line: &str) {
    let _ = app.emit("native-log", json!({ "stream": stream, "line": line }));
}

fn pump<R: Read + Send + 'static>(app: AppHandle, stream: &'static str, reader: R) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        for line in BufReader::new(reader).lines().map_while(Result::ok) {
            emit_line(&app, stream, &line);
        }
    })
}

/// Runs a process, streams its output, and waits for it. `stop` can kill it meanwhile.
fn run_step(app: &AppHandle, state: &NativeHandles, mut cmd: Command, stream: &'static str) -> Result<Option<i32>, String> {
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let out = child.stdout.take().map(|reader| pump(app.clone(), stream, reader));
    let err = child.stderr.take().map(|reader| pump(app.clone(), stream, reader));
    let code = wait_for(state, child)?;
    if let Some(handle) = out {
        let _ = handle.join();
    }
    if let Some(handle) = err {
        let _ = handle.join();
    }
    Ok(code)
}

/// Waits for a process to end, leaving it where `stop` finds it.
fn wait_for(state: &NativeHandles, child: Child) -> Result<Option<i32>, String> {
    *state.child.lock().unwrap_or_else(|e| e.into_inner()) = Some(child);
    loop {
        std::thread::sleep(std::time::Duration::from_millis(40));
        let mut slot = state.child.lock().unwrap_or_else(|e| e.into_inner());
        let Some(child) = slot.as_mut() else { return Ok(None) };
        match child.try_wait() {
            Ok(Some(status)) => {
                *slot = None;
                return Ok(status.code());
            }
            Ok(None) => {}
            Err(e) => return Err(e.to_string()),
        }
    }
}

/// Runs the program of `build` under the debugger, which the page drives, until it is over.
fn run_debugger(app: &AppHandle, state: &NativeHandles, build: &Path, program: &str, version: &str) -> Result<(), String> {
    let mut child = crate::debug::command(build, program)?
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("the debugger could not be started: {e}"))?;
    *state.debugger.lock().unwrap_or_else(|e| e.into_inner()) = child.stdin.take();
    let listener = child.stdout.take().map(|reader| crate::debug::listen(app.clone(), reader));
    let errors = child.stderr.take().map(|reader| pump(app.clone(), "build", reader));
    let ended = Arc::new(AtomicBool::new(false));
    let output = crate::debug::follow_output(app.clone(), build.to_path_buf(), ended.clone());
    crate::debug::announce(app, version);
    let result = wait_for(state, child);
    *state.debugger.lock().unwrap_or_else(|e| e.into_inner()) = None;
    ended.store(true, Ordering::SeqCst);
    for thread in [listener, errors, Some(output)].into_iter().flatten() {
        let _ = thread.join();
    }
    result.map(|_| ())
}

#[derive(Clone)]
struct NativeHandles {
    child: Arc<Mutex<Option<Child>>>,
    stopped: Arc<AtomicBool>,
    debugger: crate::debug::Input,
}

/// What a build is for.
#[derive(Clone, Copy, PartialEq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Purpose {
    Run,
    /// Only build: the program is not started (the code editor's Build).
    Build,
    Debug,
}

/// The application's own code (src/app): the project's files when it is saved, otherwise the
/// starter files a new project gets.
pub struct UserCode {
    starters: BTreeMap<String, String>,
    project: Option<PathBuf>,
    purpose: Purpose,
}

/// The build folder is shared by every project of one LVGL version, so the application code
/// of the previous project is replaced by this project's.
fn copy_user_code(source: &Path, user: &UserCode) -> Result<(), String> {
    let target = source.join("src").join("app");
    let _ = std::fs::remove_dir_all(&target);
    if let Some(project) = &user.project {
        crate::copy_dir(&project.join("src").join("app"), &target)?;
    }
    crate::write_missing(source, &user.starters)
}

fn build_and_run(app: &AppHandle, state: &NativeHandles, version: &str, files: &BTreeMap<String, String>, binaries: &BTreeMap<String, String>, user: &UserCode) -> Result<&'static str, String> {
    let lvgl = crate::lvgl::version_dir(version)?;
    if !lvgl.join("lvgl.h").is_file() {
        return Err(format!("LVGL {version} is not installed"));
    }
    let base = crate::data_dir().join("native").join(version);
    let source = base.join("project");
    // "build" was made by the tools of older versions, and CMake remembers its compiler.
    // A debug build has a folder of its own, so that going from one to the other compiles nothing.
    let debugging = user.purpose == Purpose::Debug;
    let build = base.join(if debugging { "build-debug" } else { "build-local" });
    if cfg!(windows) {
        if !crate::toolchain::ready() {
            return Err("The compiler is not installed yet".into());
        }
        let _ = std::fs::remove_dir_all(base.join("build"));
    }
    crate::write_tree(&source, files)?;
    crate::write_binaries(&source, binaries)?;
    copy_user_code(&source, user)?;

    if !build.join("build.ninja").is_file() {
        emit_line(app, "build", &format!("Configuring (LVGL {version}{})...", if debugging { ", debug" } else { "" }));
        let mut configure = command("cmake");
        configure
            .arg("-S").arg(&source)
            .arg("-B").arg(&build)
            .args(["-G", "Ninja", "-DCMAKE_C_COMPILER=gcc"])
            .arg(format!("-DLVGL_DIR={}", slash(&lvgl)));
        if debugging {
            configure.args(crate::debug::cmake_arguments(&base)?);
        } else {
            configure.arg("-DCMAKE_BUILD_TYPE=Release");
        }
        if cfg!(windows) {
            configure.arg(format!("-DCMAKE_PREFIX_PATH={}", slash(&crate::toolchain::sdl_dir())));
        }
        let code = run_step(app, state, configure, "build")?;
        if state.stopped.load(Ordering::SeqCst) {
            return Ok("stopped");
        }
        if code != Some(0) {
            let _ = std::fs::remove_dir_all(&build);
            return Err("configure failed".into());
        }
    }

    emit_line(app, "build", "Building...");
    let compile = || {
        let mut cmd = command("cmake");
        cmd.arg("--build").arg(&build);
        cmd
    };
    let mut code = run_step(app, state, compile(), "build")?;
    if state.stopped.load(Ordering::SeqCst) {
        return Ok("stopped");
    }
    // Windows can briefly hold ninja's log right after the last build.
    if code != Some(0) {
        std::thread::sleep(std::time::Duration::from_secs(1));
        code = run_step(app, state, compile(), "build")?;
    }
    if code != Some(0) {
        return Err("build failed".into());
    }
    if user.purpose == Purpose::Build {
        emit_line(app, "build", "Build finished");
        return Ok("built");
    }

    let program = if cfg!(windows) { "app.exe" } else { "app" };
    let exe = build.join(program);
    if debugging {
        emit_line(app, "build", &format!("Debugging {}", exe.display()));
        let _ = app.emit("native-started", json!({}));
        run_debugger(app, state, &build, program, version)?;
        return Ok(if state.stopped.load(Ordering::SeqCst) { "stopped" } else { "exited" });
    }
    emit_line(app, "build", &format!("Running {}", exe.display()));
    let _ = app.emit("native-started", json!({}));
    let code = run_step(app, state, command(&exe.to_string_lossy()), "app")?;
    if state.stopped.load(Ordering::SeqCst) {
        return Ok("stopped");
    }
    emit_line(app, "build", &format!("Exited with code {}", code.unwrap_or(-1)));
    Ok("exited")
}

/// Deletes a version's native build; only the next run has to compile LVGL again.
#[tauri::command(async)]
pub fn native_clean(state: tauri::State<NativeState>, version: String) -> Result<(), String> {
    if state.running.load(Ordering::SeqCst) {
        return Err("a native run is in progress".into());
    }
    crate::lvgl::version_dir(&version)?; // checks the form of the version: it becomes a folder name
    let dir = crate::data_dir().join("native").join(&version);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The commands that install the build tools on macOS and Linux, shown before anything runs.
/// Windows has no commands: see toolchain.rs.
fn install_plan() -> Vec<Vec<String>> {
    let text = |items: &[&str]| items.iter().map(|item| item.to_string()).collect::<Vec<_>>();
    if cfg!(target_os = "macos") {
        vec![text(&["xcode-select", "--install"]), text(&["brew", "install", "cmake", "ninja", "sdl2"])]
    } else {
        vec![text(&["pkexec", "apt-get", "install", "-y", "build-essential", "cmake", "ninja-build", "libsdl2-dev", "gdb"])]
    }
}

#[tauri::command]
pub fn tools_items(only: Option<String>) -> Value {
    crate::toolchain::items(only.as_deref())
}

#[tauri::command]
pub fn tools_plan() -> Vec<String> {
    if cfg!(windows) {
        return crate::toolchain::plan();
    }
    install_plan().iter().map(|step| step.join(" ")).collect()
}

/// Deletes the private debugger (Windows); a download brings it back.
#[tauri::command(async)]
pub fn debugger_remove(state: tauri::State<NativeState>) -> Result<(), String> {
    if state.running.swap(true, Ordering::SeqCst) {
        return Err("a native run or a download is in progress".into());
    }
    let result = crate::toolchain::remove_debugger();
    state.running.store(false, Ordering::SeqCst);
    result
}

/// Runs the plan in the background; output comes as native-log, the end as tools-exit.
#[tauri::command]
pub fn tools_install(app: AppHandle, state: tauri::State<NativeState>, only: Option<String>) -> Result<(), String> {
    if state.running.swap(true, Ordering::SeqCst) {
        return Err("already running".into());
    }
    state.stopped.store(false, Ordering::SeqCst);
    let handles = state.handles();
    let running = state.running.clone();
    std::thread::spawn(move || {
        let mut result = Ok(());
        if cfg!(windows) {
            result = crate::toolchain::install(&app, &handles.stopped, only.as_deref());
        }
        for step in install_plan().into_iter().filter(|_| !cfg!(windows)) {
            emit_line(&app, "build", &format!("> {}", step.join(" ")));
            let mut cmd = command(&step[0]);
            cmd.args(&step[1..]);
            match run_step(&app, &handles, cmd, "build") {
                Ok(Some(0)) => {}
                Ok(code) => {
                    result = Err(format!("{} ended with code {}", step[0], code.unwrap_or(-1)));
                    break;
                }
                Err(message) => {
                    result = Err(format!("{}: {message}", step[0]));
                    break;
                }
            }
        }
        running.store(false, Ordering::SeqCst);
        if let Err(message) = result.as_ref().map_err(|message| message.as_str()) {
            if message != "stopped" {
                emit_line(&app, "error", message);
            }
        }
        let _ = app.emit("tools-exit", json!({ "ok": result.is_ok(), "error": result.err() }));
    });
    Ok(())
}

/// Starts in the background and returns at once; the page follows the events.
#[tauri::command]
pub fn native_run(app: AppHandle, state: tauri::State<NativeState>, version: String, files: BTreeMap<String, String>, mut binaries: BTreeMap<String, String>, user_files: Option<BTreeMap<String, String>>, project_dir: Option<String>, purpose: Purpose) -> Result<(), String> {
    let user = UserCode { starters: user_files.unwrap_or_default(), project: project_dir.map(PathBuf::from), purpose };
    if state.running.swap(true, Ordering::SeqCst) {
        return Err("already running".into());
    }
    state.stopped.store(false, Ordering::SeqCst);
    let handles = state.handles();
    let running = state.running.clone();
    std::thread::spawn(move || {
        if let Some(project) = &user.project {
            crate::keep_program_icon(&mut binaries, project);
        }
        let result = build_and_run(&app, &handles, &version, &files, &binaries, &user);
        running.store(false, Ordering::SeqCst);
        let payload = match result {
            Ok(outcome) => json!({ "ok": true, "outcome": outcome }),
            Err(message) => {
                emit_line(&app, "error", &message);
                json!({ "ok": false, "error": message })
            }
        };
        let _ = app.emit("native-exit", payload);
    });
    Ok(())
}

/// One command for the debugger, in its machine interface.
#[tauri::command(async)]
pub fn debug_send(state: tauri::State<NativeState>, line: String) -> Result<(), String> {
    crate::debug::send(&state.debugger, &line)
}

#[tauri::command]
pub fn native_stop(state: tauri::State<NativeState>) {
    state.stopped.store(true, Ordering::SeqCst);
    if let Some(child) = state.child.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        let _ = child.kill();
    }
}

/// The studio is closing: the program it started goes with it.
pub fn stop_all(app: &AppHandle) {
    if let Some(state) = app.try_state::<NativeState>() {
        state.stopped.store(true, Ordering::SeqCst);
        if let Some(child) = state.child.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
            let _ = child.kill();
        }
    }
}
