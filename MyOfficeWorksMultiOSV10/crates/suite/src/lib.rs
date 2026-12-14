//! MyOfficeWorks: one program with four parts — MyDocs (documents, `.mdoc`), MySpeechMaster
//! (presentations, `.spch`), MyChartMaster (charts, `.mychart`) and MyDiagram (diagrams, `.mdg`) —
//! and a start screen to choose from.
//!
//! One executable runs either the start screen or one of the programs (`choose`). A program runs in a
//! process of its own, so its windows, commands, settings and data stay exactly as they were. Going
//! from the start screen to a program (or from one program to another) starts the executable again
//! for the target, placed where the current window is (`Placement`), and the current process ends
//! once the new window has drawn itself (`switch_to`): on the screen it looks like one window that
//! changes its content.
//!
//! The plugin (`init`, name "officeworks") gives every page `window.__OFFICEWORKS__` (which program,
//! the suite's preferences) and the commands to switch, to share the colour theme and the language,
//! and to keep one list of recent files for the start screen.
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Manager, Runtime, WebviewWindow, WebviewWindowBuilder};

pub const SUITE_NAME: &str = "MyOfficeWorks";
pub const SUITE_VERSION: &str = env!("CARGO_PKG_VERSION");
/// The start screen's identifier; its folder under the user's configuration folder holds suite.json.
pub const SUITE_IDENTIFIER: &str = "com.shkwon.myofficeworks";

/// Which program a new process runs (absent: the start screen).
pub const ENV_MODULE: &str = "MYOFFICEWORKS_MODULE";
/// Where the new window goes: "x,y,width,height,scale,maximized" (physical pixels).
pub const ENV_PLACE: &str = "MYOFFICEWORKS_PLACE";
/// The process of the window this one replaces (the screen change waits until it has gone).
pub const ENV_FROM: &str = "MYOFFICEWORKS_FROM";
/// A file the new process creates once its window is on the screen and drawn.
pub const ENV_READY: &str = "MYOFFICEWORKS_READY";
/// What the program does first: "new" (a new blank document), "open" (the open dialog) or "start".
pub const ENV_ACTION: &str = "MYOFFICEWORKS_ACTION";
/// The new window took this one's place: it plays the second half of the screen change ("forward",
/// or "back" towards the start screen).
pub const ENV_ENTER: &str = "MYOFFICEWORKS_ENTER";
/// A picture (JPEG) of the window this one replaces: shown from the first paint, it plays the first half
/// of the screen change while this window's page plays the second.
pub const ENV_SNAPSHOT: &str = "MYOFFICEWORKS_SNAPSHOT";
/// Tests: the folder of suite.json instead of the user's configuration folder.
pub const ENV_CONFIG: &str = "MYOFFICEWORKS_CONFIG_DIR";

/// At most this many recent files.
pub const RECENT_MAX: usize = 30;

/// The window size (logical pixels) of the start screen and of every program on a first start: one size,
/// so that going from one to another keeps the window where and as large as it was. Wide enough for the
/// widest tool bar (MyDiagram's) not to be cut.
pub const WINDOW_WIDTH: f64 = 1680.0;
pub const WINDOW_HEIGHT: f64 = 940.0;

// ───────────────────────── the programs

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Module {
    Docs,
    Speech,
    Chart,
    Diagram,
}

impl Module {
    pub const ALL: [Module; 4] = [Module::Docs, Module::Speech, Module::Chart, Module::Diagram];

    pub fn id(self) -> &'static str {
        match self {
            Module::Docs => "docs",
            Module::Speech => "speech",
            Module::Chart => "chart",
            Module::Diagram => "diagram",
        }
    }

    pub fn parse(text: &str) -> Option<Module> {
        Module::ALL.into_iter().find(|module| module.id() == text.trim().to_ascii_lowercase())
    }

    pub fn name(self) -> &'static str {
        match self {
            Module::Docs => "Documents",
            Module::Speech => "Presentations",
            Module::Chart => "Charts",
            Module::Diagram => "Diagrams",
        }
    }

    /// The program's own file type.
    pub fn extension(self) -> &'static str {
        match self {
            Module::Docs => "mdoc",
            Module::Speech => "spch",
            Module::Chart => "mychart",
            Module::Diagram => "mdg",
        }
    }

    /// Every file type that opens in this program when it is opened from the start screen, dropped on
    /// it or given on the command line. Spreadsheets go to the charts, slides to the presentations.
    pub fn extensions(self) -> &'static [&'static str] {
        match self {
            Module::Docs => &[
                "mdoc", "docx", "dotx", "docm", "doc", "rtf", "odt", "ott", "html", "htm", "xhtml", "md", "markdown", "txt", "text", "epub",
                "pages",
            ],
            Module::Speech => &["spch", "myspeech", "pptx", "ppsx", "potx", "odp", "ppt"],
            Module::Chart => &["mychart", "csv", "tsv", "tab", "json", "xml", "xlsx", "xlsm", "xls", "ods"],
            // (.json is the charts': MyDiagram opens its JSON drawings from its own Open dialog.)
            Module::Diagram => &["mdg", "mdgt", "vsdx", "vstx"],
        }
    }

    /// The program that opens `path` (by its extension).
    pub fn for_path(path: &Path) -> Option<Module> {
        let extension = path.extension()?.to_string_lossy().to_ascii_lowercase();
        Module::ALL.into_iter().find(|module| module.extensions().contains(&extension.as_str()))
    }
}

/// The program this process runs: the one named by MYOFFICEWORKS_MODULE, otherwise the one that
/// opens the first file on the command line ("Open with", a double-clicked document), otherwise none
/// (the start screen).
pub fn choose(args: &[OsString]) -> Option<Module> {
    if let Some(module) = std::env::var(ENV_MODULE).ok().as_deref().and_then(Module::parse) {
        return Some(module);
    }
    args.iter()
        .map(PathBuf::from)
        .filter(|path| !path.to_string_lossy().starts_with('-'))
        .find_map(|path| Module::for_path(&path))
}

// ───────────────────────── what this process was started with

/// A window's place on the screen: outer position and inner size in physical pixels, the monitor's
/// scale factor and whether it is maximized.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Placement {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
    pub maximized: bool,
}

impl Placement {
    pub fn encode(&self) -> String {
        format!("{},{},{},{},{},{}", self.x, self.y, self.width, self.height, self.scale, u8::from(self.maximized))
    }

    pub fn decode(text: &str) -> Option<Placement> {
        let parts: Vec<&str> = text.split(',').map(str::trim).collect();
        if parts.len() != 6 {
            return None;
        }
        let placement = Placement {
            x: parts[0].parse().ok()?,
            y: parts[1].parse().ok()?,
            width: parts[2].parse().ok()?,
            height: parts[3].parse().ok()?,
            scale: parts[4].parse().ok()?,
            maximized: parts[5] == "1",
        };
        (placement.width >= 200 && placement.height >= 150 && placement.scale > 0.1 && placement.scale < 10.0).then_some(placement)
    }

    /// The place of `window` now.
    pub fn of<R: Runtime>(window: &WebviewWindow<R>) -> Option<Placement> {
        let scale = window.scale_factor().ok()?;
        let position = window.outer_position().ok()?;
        let size = window.inner_size().ok()?;
        Some(Placement { x: position.x, y: position.y, width: size.width, height: size.height, scale, maximized: window.is_maximized().unwrap_or(false) })
    }

    /// The same window 32 pixels down and right, not maximized (a second window beside the first).
    pub fn cascaded(&self) -> Placement {
        let step = (32.0 * self.scale).round() as i32;
        Placement { x: self.x + step, y: self.y + step, maximized: false, ..*self }
    }

    /// Logical position and size for a window builder.
    pub fn logical(&self) -> (f64, f64, f64, f64) {
        (f64::from(self.x) / self.scale, f64::from(self.y) / self.scale, f64::from(self.width) / self.scale, f64::from(self.height) / self.scale)
    }

    /// `builder` placed here.
    pub fn apply<'a, R: Runtime, M: Manager<R>>(&self, builder: WebviewWindowBuilder<'a, R, M>) -> WebviewWindowBuilder<'a, R, M> {
        let (x, y, width, height) = self.logical();
        builder.position(x, y).inner_size(width, height).maximized(self.maximized)
    }
}

#[derive(Default, Debug, Clone)]
pub struct Startup {
    pub placement: Option<Placement>,
    pub ready_file: Option<PathBuf>,
    pub action: Option<String>,
    pub enter: Option<String>,
    pub snapshot: Option<PathBuf>,
    pub from: Option<u32>,
}

static STARTUP: OnceLock<Startup> = OnceLock::new();

/// Reads (once) what the start screen or another program handed to this process, and takes it out of
/// the environment so that processes this one starts (a program's restart) do not see it again.
/// Call it first in main(), before any thread starts.
pub fn startup() -> &'static Startup {
    STARTUP.get_or_init(|| {
        let take = |name: &str| {
            let value = std::env::var(name).ok().filter(|value| !value.trim().is_empty());
            std::env::remove_var(name);
            value
        };
        Startup {
            placement: take(ENV_PLACE).as_deref().and_then(Placement::decode),
            ready_file: take(ENV_READY).map(PathBuf::from),
            action: take(ENV_ACTION).filter(|action| valid_action(action)),
            enter: take(ENV_ENTER).filter(|enter| enter == "forward" || enter == "back"),
            snapshot: take(ENV_SNAPSHOT).map(PathBuf::from),
            from: take(ENV_FROM).and_then(|pid| pid.trim().parse().ok()),
        }
    })
}

/// Where the program's main window opens when the start screen or another program started it.
pub fn placement() -> Option<Placement> {
    startup().placement
}

// ───────────────────────── preferences and recent files (suite.json)

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Recent {
    pub path: String,
    pub module: Option<Module>,
    /// Milliseconds since 1970.
    pub time: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Prefs {
    /// The colour theme (an id of the start screen's theme list, "system" or "custom").
    pub theme: Option<String>,
    /// "ko" or "en".
    pub language: Option<String>,
    /// The screen change between the start screen and the functions (one for the whole program):
    /// its kind ("flip", "cube", … "random", "none"), its length in milliseconds, ease and depth.
    pub transition: Option<String>,
    pub transition_ms: Option<u32>,
    pub transition_ease: Option<String>,
    pub transition_depth: Option<String>,
    /// The start screen shows its welcome window when the program starts (true unless switched off).
    pub welcome: Option<bool>,
    pub recent: Vec<Recent>,
}

/// The user's configuration folder (Roaming AppData on Windows).
fn config_base() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("APPDATA").map(PathBuf::from)
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Library").join("Application Support"))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))
    }
}

/// The folder of suite.json (and the start screen's window place).
pub fn suite_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os(ENV_CONFIG).filter(|dir| !dir.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    config_base().map(|base| base.join(SUITE_IDENTIFIER))
}

fn prefs_file() -> Option<PathBuf> {
    suite_dir().map(|dir| dir.join("suite.json"))
}

/// One writer at a time inside this process; across processes the file is replaced whole.
static PREFS_LOCK: Mutex<()> = Mutex::new(());

pub fn read_prefs_at(path: &Path) -> Prefs {
    std::fs::read_to_string(path).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

pub fn write_prefs_at(path: &Path, prefs: &Prefs) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    }
    let text = serde_json::to_string_pretty(prefs).map_err(|error| error.to_string())?;
    let temp = path.with_extension(format!("json.{}.tmp", std::process::id()));
    std::fs::write(&temp, text).map_err(|error| error.to_string())?;
    std::fs::rename(&temp, path).map_err(|error| {
        let _ = std::fs::remove_file(&temp);
        error.to_string()
    })
}

pub fn read_prefs() -> Prefs {
    prefs_file().map(|path| read_prefs_at(&path)).unwrap_or_default()
}

/// Reads suite.json, lets `change` edit it and writes it back.
pub fn update_prefs(change: impl FnOnce(&mut Prefs)) -> Result<Prefs, String> {
    let _guard = PREFS_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let path = prefs_file().ok_or("no configuration folder")?;
    let mut prefs = read_prefs_at(&path);
    change(&mut prefs);
    write_prefs_at(&path, &prefs)?;
    Ok(prefs)
}

/// The language chosen in the installer (`install-language` next to suite.json, written by
/// windows/hooks.nsh) becomes the suite's language — once: the marker is deleted.
pub fn take_install_language() -> Option<String> {
    let marker = suite_dir()?.join("install-language");
    let language = std::fs::read_to_string(&marker).ok()?.trim().to_string();
    let _ = std::fs::remove_file(&marker);
    if language != "ko" && language != "en" {
        return None;
    }
    update_prefs(|prefs| prefs.language = Some(language.clone())).ok()?;
    Some(language)
}

/// What a program may be asked to do first: "new", "open", "start", "settings" (the start screen's settings,
/// asked for by a function) or "sample:<file>" (an example from samples/, opened as an untitled copy so that
/// the example itself is never overwritten).
pub fn valid_action(action: &str) -> bool {
    match action.strip_prefix("sample:") {
        Some(path) => Path::new(path).is_absolute() && Path::new(path).is_file(),
        None => matches!(action, "new" | "open" | "start" | "settings"),
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn same_path(a: &str, b: &str) -> bool {
    if cfg!(windows) {
        a.replace('/', "\\").eq_ignore_ascii_case(&b.replace('/', "\\"))
    } else {
        a == b
    }
}

/// `path` at the top of the recent files (once), the list cut at RECENT_MAX.
pub fn add_recent(prefs: &mut Prefs, path: &str, module: Option<Module>, time: u64) {
    let module = module.or_else(|| Module::for_path(Path::new(path)));
    prefs.recent.retain(|entry| !same_path(&entry.path, path));
    prefs.recent.insert(0, Recent { path: path.to_string(), module, time });
    prefs.recent.truncate(RECENT_MAX);
}

// ───────────────────────── starting a program

/// Starts this executable again for `target` (None: the start screen) with `files`, placed at
/// `place`. Returns the child and the file it creates once its window is drawn.
pub fn spawn(target: Option<Module>, files: &[PathBuf], action: Option<&str>, place: Option<&Placement>, enter: Option<&str>, snapshot: Option<&Path>) -> Result<(std::process::Child, PathBuf), String> {
    let exe = std::env::current_exe().map_err(|error| error.to_string())?;
    let ready = std::env::temp_dir().join(format!("myofficeworks-ready-{}-{}.flag", std::process::id(), now_ms()));
    let _ = std::fs::remove_file(&ready);
    let mut command = std::process::Command::new(exe);
    command.args(files);
    match target {
        Some(module) => command.env(ENV_MODULE, module.id()),
        None => command.env_remove(ENV_MODULE),
    };
    command.env(ENV_READY, &ready);
    match place {
        Some(place) => command.env(ENV_PLACE, place.encode()),
        None => command.env_remove(ENV_PLACE),
    };
    match action {
        Some(action) => command.env(ENV_ACTION, action),
        None => command.env_remove(ENV_ACTION),
    };
    match enter {
        Some(enter) => command.env(ENV_ENTER, enter),
        None => command.env_remove(ENV_ENTER),
    };
    match snapshot {
        Some(snapshot) => command.env(ENV_SNAPSHOT, snapshot),
        None => command.env_remove(ENV_SNAPSHOT),
    };
    // In this window's place: the next one waits for this process to end before it plays the change.
    match enter {
        Some(_) => command.env(ENV_FROM, std::process::id().to_string()),
        None => command.env_remove(ENV_FROM),
    };
    command.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // A debug build is a console program: no console window of its own for the child.
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let child = command.spawn().map_err(|error| error.to_string())?;
    Ok((child, ready))
}

/// Waits until the started process has drawn its window (true), has ended (false) or `timeout`
/// passed (true: it is still starting, slowly — the current window may go).
pub fn wait_ready(child: &mut std::process::Child, ready: &Path, timeout: Duration) -> bool {
    let start = Instant::now();
    loop {
        if ready.exists() {
            let _ = std::fs::remove_file(ready);
            return true;
        }
        if let Ok(Some(_)) = child.try_wait() {
            return false;
        }
        if start.elapsed() > timeout {
            return true;
        }
        std::thread::sleep(Duration::from_millis(40));
    }
}

// ───────────────────────── the screen change's picture

/// A JPEG of `window`'s inner area (its own pixels, even when covered), in the temporary folder.
#[cfg(windows)]
fn snapshot_window<R: Runtime>(window: &tauri::WebviewWindow<R>) -> Option<PathBuf> {
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    };
    use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
    use windows::Win32::UI::WindowsAndMessaging::GetClientRect;
    let hwnd = HWND(window.hwnd().ok()?.0);
    let (width, height, pixels) = unsafe {
        let mut rect = RECT::default();
        GetClientRect(hwnd, &mut rect).ok()?;
        let (width, height) = (rect.right - rect.left, rect.bottom - rect.top);
        if width <= 0 || height <= 0 {
            return None;
        }
        let screen = GetDC(None);
        let dc = CreateCompatibleDC(Some(screen));
        let bitmap = CreateCompatibleBitmap(screen, width, height);
        let previous = SelectObject(dc, bitmap.into());
        // PW_CLIENTONLY | PW_RENDERFULLCONTENT: the web view's own drawing, not the screen.
        let printed = PrintWindow(hwnd, dc, PRINT_WINDOW_FLAGS(1 | 2)).as_bool();
        let mut info = BITMAPINFO::default();
        info.bmiHeader = BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: width, biHeight: -height, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() };
        let mut pixels = vec![0u8; width as usize * height as usize * 4];
        let lines = GetDIBits(dc, bitmap, 0, height as u32, Some(pixels.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS);
        SelectObject(dc, previous);
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(dc);
        ReleaseDC(None, screen);
        if !printed || lines == 0 {
            return None;
        }
        (width as u32, height as u32, pixels)
    };
    let rgb: Vec<u8> = pixels.chunks_exact(4).flat_map(|px| [px[2], px[1], px[0]]).collect();
    let path = std::env::temp_dir().join(format!("myofficeworks-change-{}-{}.jpg", std::process::id(), now_ms()));
    let file = std::fs::File::create(&path).ok()?;
    let encoded = image::codecs::jpeg::JpegEncoder::new_with_quality(std::io::BufWriter::new(file), 85).encode(&rgb, width, height, image::ExtendedColorType::Rgb8);
    if encoded.is_err() {
        let _ = std::fs::remove_file(&path);
        return None;
    }
    Some(path)
}

#[cfg(not(windows))]
fn snapshot_window<R: Runtime>(_window: &tauri::WebviewWindow<R>) -> Option<PathBuf> {
    None
}

/// A picture of this window now, as a data URL (the settings' preview of the screen change).
#[tauri::command]
async fn snapshot<R: Runtime>(app: AppHandle<R>) -> Option<String> {
    use base64::Engine;
    let path = app.get_webview_window("main").and_then(|window| snapshot_window(&window))?;
    let bytes = std::fs::read(&path).ok();
    let _ = std::fs::remove_file(&path);
    Some(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes?)))
}

/// The picture handed to this process, as a data URL (read once; the file is removed).
/// What the system clipboard holds, for a function to paste what another one (or another program) copied:
/// { text, html, picture } — the picture as a PNG data URL, or null. Read here, not by the page: the page's
/// clipboard asks the user for permission first.
#[tauri::command]
async fn clipboard() -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(read_clipboard).await.map_err(|error| error.to_string())?
}

fn read_clipboard() -> Result<serde_json::Value, String> {
    use base64::Engine;
    let mut clipboard = arboard::Clipboard::new().map_err(|error| error.to_string())?;
    let html = clipboard.get().html().ok().filter(|html| !html.trim().is_empty());
    let text = clipboard.get_text().unwrap_or_default();
    let picture = clipboard.get_image().ok().and_then(|image| {
        let pixels = image::RgbaImage::from_raw(image.width as u32, image.height as u32, image.bytes.into_owned())?;
        let mut png = Vec::new();
        pixels.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).ok()?;
        Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)))
    });
    Ok(serde_json::json!({ "text": text, "html": html, "picture": picture }))
}

/// The start screen's name of an example file (samples/index.json next to it), in the file's language:
/// every function names an example it opens the same way. None for any other file.
#[tauri::command]
fn example_name(path: PathBuf) -> Option<String> {
    example_name_at(&path)
}

pub fn example_name_at(path: &Path) -> Option<String> {
    let file = path.file_name()?.to_str()?;
    let language = if file.contains(".en.") { "en" } else { "ko" };
    let mut dir = path.parent();
    for _ in 0..4 {
        let here = dir?;
        let index = here.join("index.json");
        if index.is_file() {
            let index: serde_json::Value = serde_json::from_slice(&std::fs::read(&index).ok()?).ok()?;
            let relative = path.strip_prefix(here).ok()?.to_str()?.replace('\\', "/");
            let programs = index.get("programs")?.as_object()?;
            return programs.values().filter_map(|program| program.get("items")?.as_array()).flatten().find_map(|item| {
                let files = item.get("files")?.as_object()?;
                files.values().any(|f| f.as_str() == Some(relative.as_str())).then(|| item.get(language)?.get("name")?.as_str().map(str::to_string))?
            });
        }
        dir = here.parent();
    }
    None
}

/// Resolves once this window has taken the other's place: this window is drawn and shown, and the process of
/// the window it replaces has ended (at most a few seconds). The screen change plays after it, so that it never
/// plays while Windows is still fading this window in over the old one.
#[tauri::command]
async fn handover<R: Runtime>(app: AppHandle<R>) {
    let from = startup().from;
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(10) {
            let drawn = app.state::<SuiteState>().drawn.load(Ordering::SeqCst);
            let shown = app.get_webview_window("main").is_some_and(|window| window.is_visible().unwrap_or(false));
            if drawn && shown {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        if let Some(pid) = from {
            wait_exit(pid, Duration::from_secs(4));
            // The window's own appearing (a short fade on Windows) has ended too.
            std::thread::sleep(Duration::from_millis(80));
        }
    })
    .await;
}

#[cfg(windows)]
fn wait_exit(pid: u32, limit: Duration) {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE};
    // SAFETY: the handle is opened, waited on and closed here.
    unsafe {
        if let Ok(process) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
            let _ = WaitForSingleObject(process, u32::try_from(limit.as_millis()).unwrap_or(u32::MAX));
            let _ = CloseHandle(process);
        }
    }
}

#[cfg(not(windows))]
fn wait_exit(pid: u32, limit: Duration) {
    let start = Instant::now();
    let alive = std::path::PathBuf::from(format!("/proc/{pid}"));
    while start.elapsed() < limit && alive.exists() {
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn snapshot_url() -> Option<String> {
    static URL: OnceLock<Option<String>> = OnceLock::new();
    URL.get_or_init(|| {
        use base64::Engine;
        let path = startup().snapshot.clone()?;
        let bytes = std::fs::read(&path).ok();
        let _ = std::fs::remove_file(&path);
        let bytes = bytes.filter(|bytes| bytes.len() > 100 && bytes.len() < 16 * 1024 * 1024)?;
        Some(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
    })
    .clone()
}

// ───────────────────────── the plugin

struct SuiteState {
    module: Option<Module>,
    action: Mutex<Option<String>>,
    drawn: AtomicBool,
    switching: AtomicBool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ModuleInfo {
    id: &'static str,
    name: &'static str,
    extension: &'static str,
    extensions: &'static [&'static str],
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SuiteInfo {
    suite: &'static str,
    version: &'static str,
    module: Option<Module>,
    modules: Vec<ModuleInfo>,
    theme: Option<String>,
    language: Option<String>,
    transition: String,
    transition_ms: u32,
    transition_ease: String,
    transition_depth: String,
    welcome: bool,
    /// This window took another's place: "forward" or "back" (it plays the second half of the change).
    enter: Option<String>,
}

fn suite_info(module: Option<Module>) -> SuiteInfo {
    let prefs = read_prefs();
    SuiteInfo {
        suite: SUITE_NAME,
        version: SUITE_VERSION,
        module,
        modules: Module::ALL.into_iter().map(|m| ModuleInfo { id: m.id(), name: m.name(), extension: m.extension(), extensions: m.extensions() }).collect(),
        // Nobody chose a theme yet: every program follows the system ("system"), not its own default.
        theme: prefs.theme.or_else(|| Some("system".into())),
        language: prefs.language,
        transition: prefs.transition.unwrap_or_else(|| "flip".into()),
        transition_ms: prefs.transition_ms.unwrap_or(650).clamp(200, 2000),
        transition_ease: prefs.transition_ease.unwrap_or_else(|| "smooth".into()),
        transition_depth: prefs.transition_depth.unwrap_or_else(|| "normal".into()),
        welcome: prefs.welcome.unwrap_or(true),
        enter: startup().enter.clone(),
    }
}

#[tauri::command]
fn info(state: tauri::State<'_, SuiteState>) -> SuiteInfo {
    suite_info(state.module)
}

/// What the program should do first (once): "new", "open", "start" or nothing.
#[tauri::command]
fn take_action(state: tauri::State<'_, SuiteState>) -> Option<String> {
    state.action.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).take()
}

/// The main window's page has loaded and drawn (the start screen may go).
#[tauri::command]
fn drawn<R: Runtime>(window: WebviewWindow<R>, state: tauri::State<'_, SuiteState>) {
    if window.label() == "main" {
        state.drawn.store(true, Ordering::SeqCst);
    }
}

#[tauri::command]
fn set_prefs(theme: Option<String>, language: Option<String>, transition: Option<String>, transition_ms: Option<u32>, transition_ease: Option<String>, transition_depth: Option<String>, welcome: Option<bool>) -> Result<(), String> {
    let word = |value: Option<String>| value.filter(|v| !v.is_empty() && v.len() < 32 && v.chars().all(|c| c.is_ascii_alphanumeric()));
    update_prefs(|prefs| {
        if welcome.is_some() {
            prefs.welcome = welcome;
        }
        if let Some(value) = word(transition) {
            prefs.transition = Some(value);
        }
        if let Some(ms) = transition_ms {
            prefs.transition_ms = Some(ms.clamp(200, 2000));
        }
        if let Some(value) = word(transition_ease) {
            prefs.transition_ease = Some(value);
        }
        if let Some(value) = word(transition_depth) {
            prefs.transition_depth = Some(value);
        }
        if let Some(theme) = theme.filter(|theme| !theme.is_empty() && theme.len() < 64) {
            prefs.theme = Some(theme);
        }
        if let Some(language) = language.filter(|language| language == "ko" || language == "en") {
            prefs.language = Some(language);
        }
    })
    .map(|_| ())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RecentEntry {
    path: String,
    name: String,
    folder: String,
    module: Option<Module>,
    time: u64,
    exists: bool,
}

#[tauri::command]
fn recent_list() -> Vec<RecentEntry> {
    read_prefs()
        .recent
        .into_iter()
        .map(|entry| {
            let path = PathBuf::from(&entry.path);
            RecentEntry {
                name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| entry.path.clone()),
                folder: path.parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
                exists: path.is_file(),
                module: entry.module.or_else(|| Module::for_path(&path)),
                time: entry.time,
                path: entry.path,
            }
        })
        .collect()
}

/// A file the program opened or saved, for the start screen's recent files.
#[tauri::command]
fn recent_add(path: String, state: tauri::State<'_, SuiteState>) -> Result<(), String> {
    if path.trim().is_empty() || !Path::new(&path).is_absolute() {
        return Ok(());
    }
    let module = Module::for_path(Path::new(&path)).or(state.module);
    update_prefs(|prefs| add_recent(prefs, &path, module, now_ms())).map(|_| ())
}

#[tauri::command]
fn recent_remove(path: String) -> Result<(), String> {
    update_prefs(|prefs| prefs.recent.retain(|entry| !same_path(&entry.path, &path))).map(|_| ())
}

#[tauri::command]
fn recent_clear() -> Result<(), String> {
    update_prefs(|prefs| prefs.recent.clear()).map(|_| ())
}

/// Starts `target` ("home", "docs", "speech", "chart", "diagram") with `files`. In a new window (beside this one)
/// when `new_window`; otherwise in this window's place, and this process ends once the new window is
/// on the screen. The page has already asked about unsaved work. Errors when the program could not
/// start; this window then stays.
#[tauri::command]
async fn switch_to<R: Runtime>(app: AppHandle<R>, target: String, files: Option<Vec<PathBuf>>, action: Option<String>, new_window: Option<bool>) -> Result<(), String> {
    let module = if target == "home" { None } else { Some(Module::parse(&target).ok_or_else(|| format!("unknown program: {target}"))?) };
    let state = app.state::<SuiteState>();
    let new_window = new_window.unwrap_or(false);
    if !new_window && state.switching.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let place = app.get_webview_window("main").and_then(|window| Placement::of(&window));
    let place = if new_window { place.map(|place| place.cascaded()) } else { place };
    let files = files.unwrap_or_default();
    // A function opened with nothing to open starts a new document: its own start page never shows in the
    // program (the start screen is the program's one start page).
    let action = action.or_else(|| (module.is_some() && files.is_empty()).then(|| "new".to_string()));
    // In this window's place: the new window plays the second half of the screen change.
    let enter = if new_window { None } else if module.is_none() { Some("back") } else { Some("forward") };
    // A picture of this window: the next one shows it until the change has played (never a blank window).
    let snapshot = if new_window { None } else { app.get_webview_window("main").and_then(|window| snapshot_window(&window)) };
    let started = spawn(module, &files, action.as_deref(), place.as_ref(), enter, snapshot.as_deref());
    let (mut child, ready) = match started {
        Ok(started) => started,
        Err(error) => {
            state.switching.store(false, Ordering::SeqCst);
            if let Some(snapshot) = &snapshot {
                let _ = std::fs::remove_file(snapshot);
            }
            return Err(error);
        }
    };
    if new_window {
        // Nobody waits for it: its ready file is not needed.
        std::thread::spawn(move || {
            let _ = wait_ready(&mut child, &ready, Duration::from_secs(60));
        });
        return Ok(());
    }
    let ok = tauri::async_runtime::spawn_blocking(move || wait_ready(&mut child, &ready, Duration::from_secs(30))).await.unwrap_or(false);
    if !ok {
        state.switching.store(false, Ordering::SeqCst);
        return Err("the program ended before its window opened".into());
    }
    app.exit(0);
    Ok(())
}

/// Opens `paths`, each in the program for its type: the first program in this window's place (this
/// process ends), any other in a window of its own. Files no program opens are returned.
#[tauri::command]
async fn open_files<R: Runtime>(app: AppHandle<R>, paths: Vec<PathBuf>) -> Result<Vec<PathBuf>, String> {
    let mut groups: Vec<(Module, Vec<PathBuf>)> = Vec::new();
    let mut unknown = Vec::new();
    for path in paths {
        match Module::for_path(&path) {
            Some(module) => match groups.iter_mut().find(|(m, _)| *m == module) {
                Some((_, list)) => list.push(path),
                None => groups.push((module, vec![path])),
            },
            None => unknown.push(path),
        }
    }
    let mut groups = groups.into_iter();
    let Some((first, first_files)) = groups.next() else { return Ok(unknown) };
    for (module, files) in groups {
        let _ = switch_to(app.clone(), module.id().into(), Some(files), None, Some(true)).await;
    }
    switch_to(app, first.id().into(), Some(first_files), None, Some(false)).await?;
    Ok(unknown)
}

fn init_script(module: Option<Module>) -> String {
    let info = serde_json::to_string(&suite_info(module)).unwrap_or_else(|_| "{}".into());
    let enter = startup().enter.is_some();
    let snapshot = serde_json::to_string(&snapshot_url()).unwrap_or_else(|_| "null".into());
    format!(
        r#"(function () {{
  if (window.__OFFICEWORKS__) return;
  Object.defineProperty(window, '__OFFICEWORKS__', {{ value: Object.freeze({info}), configurable: false }});
  if (window.top !== window) return;
  // Only the main window: the program's other windows (menus, dialogs such as "save changes?") are not part of the change.
  var label = '';
  try {{ label = window.__TAURI_INTERNALS__.metadata.currentWindow.label; }} catch (e) {{}}
  if (label !== 'main') return;
  // Once per window: a reload of the page is not a screen change.
  var again = false;
  try {{ again = sessionStorage.getItem('ow-arrived') === '1'; sessionStorage.setItem('ow-arrived', '1'); }} catch (e) {{}}
  if ({enter} && !again) {{
    // This window took another's place: what lies beside the title row waits, hidden, for the second
    // half of the screen change (suite.js plays it once the page is built; at most 6 s hidden).
    // The page has no <html> element yet when this runs: hide as soon as it is there (before the first paint).
    var hide = function () {{
      var root = document.documentElement;
      if (!root) return false;
      try {{
        root.classList.add('ow-arrive');
        var style = document.createElement('style');
        style.textContent = 'html.ow-arrive #menubar ~ *:not(#window-controls):not(.resize-grip) {{ visibility: hidden !important; }}';
        root.appendChild(style);
        // The window this one replaced, beside the title row, until the change has played (suite.js).
        var picture = {snapshot};
        if (picture) {{
          var layer = document.createElement('div');
          layer.id = 'ow-snapshot';
          layer.setAttribute('aria-hidden', 'true');
          // The whole window, title row included, until the change plays: the title row of this page is drawn in
          // steps while it loads (suite.js uncovers it when the change starts).
          layer.style.cssText = 'position:fixed;left:0;right:0;top:0;bottom:0;z-index:2147483001;pointer-events:none;overflow:hidden;';
          // An <img> decoded in the paint that first shows it: a large CSS background is drawn a frame or two
          // after the page, so the window's first frame would be empty (white).
          var image = document.createElement('img');
          image.decoding = 'sync';
          image.alt = '';
          image.src = picture;
          image.style.cssText = 'position:absolute;left:0;top:0;width:100vw;height:100vh;display:block;max-width:none;';
          layer.appendChild(image);
          root.appendChild(layer);
        }}
        setTimeout(function () {{ root.classList.remove('ow-arrive'); var left = document.getElementById('ow-snapshot'); if (left) left.remove(); }}, 10000);
      }} catch (e) {{}}
      return true;
    }};
    if (!hide()) new MutationObserver(function (_, observer) {{ if (hide()) observer.disconnect(); }}).observe(document, {{ childList: true }});
  }}
  var told = false;
  var tell = function () {{
    if (told) return; told = true;
    requestAnimationFrame(function () {{ requestAnimationFrame(function () {{
      try {{ window.__TAURI_INTERNALS__.invoke('plugin:officeworks|drawn').catch(function () {{}}); }} catch (e) {{}}
    }}); }});
  }};
  if (document.readyState === 'complete') tell(); else window.addEventListener('load', tell, {{ once: true }});
}})();"#
    )
}

/// The plugin for the start screen (`module` None) or a program.
pub fn init<R: Runtime>(module: Option<Module>) -> TauriPlugin<R> {
    let startup = startup().clone();
    Builder::new("officeworks")
        .js_init_script(init_script(module))
        .invoke_handler(tauri::generate_handler![info, take_action, drawn, set_prefs, recent_list, recent_add, recent_remove, recent_clear, switch_to, open_files, snapshot, clipboard, example_name, handover])
        .setup(move |app, _api| {
            app.manage(SuiteState { module, action: Mutex::new(startup.action.clone()), drawn: AtomicBool::new(false), switching: AtomicBool::new(false) });
            // Started by the start screen or another program: tell it when the window is up.
            if let Some(ready) = startup.ready_file.clone() {
                let app = app.clone();
                std::thread::spawn(move || {
                    let start = Instant::now();
                    while start.elapsed() < Duration::from_secs(60) {
                        let drawn = app.state::<SuiteState>().drawn.load(Ordering::SeqCst);
                        let shown = app.get_webview_window("main").is_some_and(|window| window.is_visible().unwrap_or(false));
                        if drawn && shown {
                            // One more frame on the screen before the old window goes.
                            std::thread::sleep(Duration::from_millis(60));
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(30));
                    }
                    let _ = std::fs::write(&ready, b"ready");
                });
            }
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_extension_belongs_to_one_program() {
        let mut seen = std::collections::HashSet::new();
        for module in Module::ALL {
            assert!(module.extensions().contains(&module.extension()), "{module:?} opens its own type");
            for extension in module.extensions() {
                assert!(seen.insert(*extension), "{extension} is listed twice");
            }
        }
    }

    #[test]
    fn actions_are_checked() {
        assert!(valid_action("new") && valid_action("open") && valid_action("start") && valid_action("settings"));
        assert!(!valid_action("delete") && !valid_action("sample:") && !valid_action("sample:relative/a.mdoc"));
        let file = std::env::current_exe().unwrap();
        assert!(valid_action(&format!("sample:{}", file.display())));
        assert!(!valid_action(&format!("sample:{}", file.with_extension("missing").display())));
    }

    #[test]
    fn files_go_to_their_program() {
        assert_eq!(Module::for_path(Path::new("C:/a/Report.MDOC")), Some(Module::Docs));
        assert_eq!(Module::for_path(Path::new("deck.pptx")), Some(Module::Speech));
        assert_eq!(Module::for_path(Path::new("sales.xlsx")), Some(Module::Chart));
        assert_eq!(Module::for_path(Path::new("flow.vsdx")), Some(Module::Diagram));
        assert_eq!(Module::for_path(Path::new("D:/x/plan.MDG")), Some(Module::Diagram));
        assert_eq!(Module::for_path(Path::new("notes.exe")), None);
        assert_eq!(Module::for_path(Path::new("noext")), None);
    }

    #[test]
    fn module_names_round_trip() {
        for module in Module::ALL {
            assert_eq!(Module::parse(module.id()), Some(module));
        }
        assert_eq!(Module::parse(" Chart "), Some(Module::Chart));
        assert_eq!(Module::parse("home"), None);
    }

    #[test]
    fn placement_round_trips_and_rejects_junk() {
        let place = Placement { x: -8, y: 20, width: 1320, height: 860, scale: 1.25, maximized: true };
        assert_eq!(Placement::decode(&place.encode()), Some(place));
        assert_eq!(Placement::decode("1,2,3"), None);
        assert_eq!(Placement::decode("0,0,10,10,1,0"), None, "too small to be a window");
        assert_eq!(Placement::decode("a,b,c,d,e,f"), None);
        let next = place.cascaded();
        assert_eq!((next.x, next.y, next.maximized), (32, 60, false));
    }

    #[test]
    fn recent_files_move_to_the_top_once() {
        let mut prefs = Prefs::default();
        add_recent(&mut prefs, "C:/a/one.mdoc", None, 1);
        add_recent(&mut prefs, "C:/a/two.spch", None, 2);
        add_recent(&mut prefs, "C:/a/one.mdoc", None, 3);
        assert_eq!(prefs.recent.iter().map(|r| r.path.as_str()).collect::<Vec<_>>(), ["C:/a/one.mdoc", "C:/a/two.spch"]);
        assert_eq!(prefs.recent[0].module, Some(Module::Docs));
        assert_eq!(prefs.recent[1].module, Some(Module::Speech));
        for i in 0..40 {
            add_recent(&mut prefs, &format!("C:/b/{i}.mychart"), None, 10 + i);
        }
        assert_eq!(prefs.recent.len(), RECENT_MAX);
        assert_eq!(prefs.recent[0].path, "C:/b/39.mychart");
    }

    #[test]
    fn prefs_file_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sub").join("suite.json");
        assert_eq!(read_prefs_at(&path), Prefs::default(), "a missing file is the defaults");
        let mut prefs = Prefs { theme: Some("tokyo".into()), language: Some("en".into()), transition: Some("cube".into()), transition_ms: Some(900), ..Prefs::default() };
        add_recent(&mut prefs, "/x/y.mychart", None, 5);
        write_prefs_at(&path, &prefs).unwrap();
        assert_eq!(read_prefs_at(&path), prefs);
        std::fs::write(&path, "not json").unwrap();
        assert_eq!(read_prefs_at(&path), Prefs::default(), "a damaged file is the defaults");
    }

    #[test]
    fn examples_are_named_as_on_the_start_screen() {
        let samples = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../samples");
        assert_eq!(example_name_at(&samples.join("chart/business/monthly-sales.ko.mychart")).as_deref(), Some("월별 매출"));
        assert_eq!(example_name_at(&samples.join("chart/business/monthly-sales.en.mychart")).as_deref(), Some("Monthly sales"));
        assert_eq!(example_name_at(&samples.join("diagram/flow/order-flowchart.ko.mdg")).as_deref(), Some("주문 처리 순서도"));
        assert_eq!(example_name_at(&samples.join("nowhere.ko.mdoc")), None);
    }

    #[test]
    fn the_command_line_chooses_the_program() {
        // MYOFFICEWORKS_MODULE is not set in the test process.
        assert_eq!(choose(&["--flag".into(), "C:/x/a.spch".into()]), Some(Module::Speech));
        assert_eq!(choose(&["C:/x/a.unknown".into(), "b.mychart".into()]), Some(Module::Chart));
        assert_eq!(choose(&[]), None);
    }
}
