//! The start screen: the four programs, recent files of all three, the colour theme and the language.
//! No menus and no tool bar — choosing a program starts it in this window's place (the plugin's
//! switch_to) and this process ends.
use officeworks_suite::{Module, Placement};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Every webview of the start screen shares these (WebView2 refuses a second environment with other arguments).
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";
const MIN_WIDTH: f64 = 960.0;
const MIN_HEIGHT: f64 = 640.0;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgramVersion {
    id: &'static str,
    name: &'static str,
    version: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    name: String,
    version: String,
    commit: &'static str,
    rustc: &'static str,
    build_time: u64,
    target: &'static str,
    profile: &'static str,
    tauri: &'static str,
    os: &'static str,
    arch: &'static str,
    programs: Vec<ProgramVersion>,
}

fn program_version(module: Module) -> &'static str {
    match module {
        Module::Docs => mydocs_lib::APP_VERSION,
        Module::Speech => myspeechmaster_lib::APP_VERSION,
        Module::Chart => mychartmaster_lib::APP_VERSION,
        Module::Diagram => mydiagram_lib::APP_VERSION,
    }
}

#[tauri::command]
fn app_info(app: AppHandle) -> AppInfo {
    AppInfo {
        name: app.package_info().name.clone(),
        version: app.package_info().version.to_string(),
        commit: env!("BUILD_COMMIT"),
        rustc: env!("BUILD_RUSTC"),
        build_time: env!("BUILD_UNIX_TIME").parse().unwrap_or(0),
        target: env!("BUILD_TARGET"),
        profile: env!("BUILD_PROFILE"),
        tauri: tauri::VERSION,
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        programs: Module::ALL.into_iter().map(|m| ProgramVersion { id: m.id(), name: m.name(), version: program_version(m) }).collect(),
    }
}

/// Which of `paths` exist (recent files that were moved or deleted are shown dimmed).
#[tauri::command]
fn paths_exist(paths: Vec<PathBuf>) -> Vec<bool> {
    paths.iter().map(|path| path.is_file()).collect()
}

/// Moves (edge = None) or resizes the window from a press on the title row or the window's edge.
#[tauri::command]
fn window_drag(window: WebviewWindow, edge: Option<String>) -> Result<(), String> {
    #[cfg(windows)]
    {
        #[link(name = "user32")]
        extern "system" {
            fn ReleaseCapture() -> i32;
            fn PostMessageW(hwnd: *mut std::ffi::c_void, msg: u32, wparam: usize, lparam: isize) -> i32;
        }
        const WM_SYSCOMMAND: u32 = 0x0112;
        let command = match edge.as_deref() {
            None => 0xF012,
            Some("West") => 0xF001,
            Some("East") => 0xF002,
            Some("North") => 0xF003,
            Some("NorthWest") => 0xF004,
            Some("NorthEast") => 0xF005,
            Some("South") => 0xF006,
            Some("SouthWest") => 0xF007,
            Some(_) => 0xF008,
        };
        let hwnd = window.hwnd().map_err(|error| error.to_string())?;
        unsafe {
            ReleaseCapture();
            PostMessageW(hwnd.0 as _, WM_SYSCOMMAND, command, 0);
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        use tauri::window::ResizeDirection;
        let direction = match edge.as_deref() {
            None => return window.start_dragging().map_err(|error| error.to_string()),
            Some("West") => ResizeDirection::West,
            Some("East") => ResizeDirection::East,
            Some("North") => ResizeDirection::North,
            Some("NorthWest") => ResizeDirection::NorthWest,
            Some("NorthEast") => ResizeDirection::NorthEast,
            Some("South") => ResizeDirection::South,
            Some("SouthWest") => ResizeDirection::SouthWest,
            Some(_) => ResizeDirection::SouthEast,
        };
        window.start_resize_dragging(direction).map_err(|error| error.to_string())
    }
}

/// The suite's guide ("guide" or "tutorial") in `language`, opened in the system's browser. Installed
/// in guide/ (chart's own documents are in docs/); in a debug build, the project's guide/ folder.
#[tauri::command]
fn open_guide(app: AppHandle, kind: String, language: String) -> Result<(), String> {
    use tauri::Manager;
    let base = match kind.as_str() {
        "guide" => "UsersGuide",
        "tutorial" => "Tutorial",
        _ => return Err(format!("unknown guide: {kind}")),
    };
    let name = if language == "en" { format!("{base}.en.html") } else { format!("{base}.html") };
    let candidates = [
        app.path().resource_dir().ok().map(|dir| dir.join("guide").join(&name)),
        Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("guide").join(&name)),
    ];
    let path = candidates.into_iter().flatten().find(|path| path.is_file()).ok_or_else(|| name.clone())?;
    open_in_system(&path)
}

#[derive(Serialize)]
struct Examples {
    /// The samples folder (absolute): the catalogue's file names are relative to it.
    dir: String,
    index: serde_json::Value,
}

/// The start screen's examples: samples/index.json (npm run samples), installed with the program or,
/// in a debug build, the project's samples/ folder.
#[tauri::command]
fn examples(app: AppHandle) -> Result<Examples, String> {
    use tauri::Manager;
    let candidates = [
        app.path().resource_dir().ok().map(|dir| dir.join("samples")),
        Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("samples")),
    ];
    let dir = candidates.into_iter().flatten().find(|dir| dir.join("index.json").is_file()).ok_or("samples/index.json is missing (npm run samples)")?;
    let text = std::fs::read_to_string(dir.join("index.json")).map_err(|error| error.to_string())?;
    let index = serde_json::from_str(&text).map_err(|error| error.to_string())?;
    let dir = dunce_path(&dir);
    Ok(Examples { dir, index })
}

/// A path without Windows' \\?\ prefix and without "..", as the programs expect.
fn dunce_path(path: &std::path::Path) -> String {
    let path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let text = path.to_string_lossy().into_owned();
    text.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(text)
}

/// Opens a file with the program the system chooses for it.
fn open_in_system(path: &std::path::Path) -> Result<(), String> {
    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;
        let mut command = std::process::Command::new("rundll32.exe");
        command.arg("url.dll,FileProtocolHandler").arg(path).creation_flags(0x0800_0000);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = std::process::Command::new("open");
        command.arg(path);
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(path);
        command
    };
    command.spawn().map(|_| ()).map_err(|error| error.to_string())
}

/// The page has drawn itself: the window appears without a white flash.
#[tauri::command]
fn window_ready(window: WebviewWindow) {
    let _ = window.show();
    let _ = window.set_focus();
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// The start screen's own window place (where it was last time it was closed).
fn place_file() -> Option<PathBuf> {
    officeworks_suite::suite_dir().map(|dir| dir.join("start-window.json"))
}

fn saved_place() -> Option<Placement> {
    let text = std::fs::read_to_string(place_file()?).ok()?;
    serde_json::from_str::<Placement>(&text).ok().filter(|place| place.width >= 200 && place.height >= 150 && place.scale > 0.1)
}

static LAST_PLACE: Mutex<Option<Placement>> = Mutex::new(None);

fn remember_place(window: &WebviewWindow) {
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    if let Some(place) = Placement::of(window) {
        // Maximized: keep the size it had before, with the flag.
        let mut last = LAST_PLACE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let place = match (*last, place.maximized) {
            (Some(before), true) => Placement { maximized: true, ..before },
            _ => place,
        };
        *last = Some(place);
    }
}

fn store_place() {
    let place = *LAST_PLACE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let (Some(place), Some(path)) = (place, place_file()) {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(path, serde_json::to_string(&place).unwrap_or_default());
    }
}

/// The page's language for the first draw (the window opens in the right words).
fn language_script() -> String {
    let prefs = officeworks_suite::read_prefs();
    format!(
        "window.__OFFICEWORKS_START__ = {{ theme: {}, language: {} }};",
        serde_json::to_string(&prefs.theme).unwrap_or_else(|_| "null".into()),
        serde_json::to_string(&prefs.language).unwrap_or_else(|_| "null".into())
    )
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(officeworks_suite::init(None))
        .setup(|app| {
            let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .additional_browser_args(BROWSER_ARGS)
                .title(format!("MyOfficeWorks v{}", app.package_info().version))
                .decorations(false)
                .shadow(true)
                .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
                .visible(false)
                .initialization_script(language_script());
            // Back from a program: where its window was. Otherwise where the start screen was last time.
            let builder = match officeworks_suite::placement().or_else(saved_place) {
                Some(place) => {
                    let (x, y, width, height) = place.logical();
                    builder.position(x, y).inner_size(width.max(MIN_WIDTH), height.max(MIN_HEIGHT)).maximized(place.maximized)
                }
                None => builder.inner_size(officeworks_suite::WINDOW_WIDTH, officeworks_suite::WINDOW_HEIGHT).center(),
            };
            let main = builder.build()?;
            remember_place(&main);
            // The page shows the window once drawn; if it never runs, show it anyway.
            let unshown = main.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(10));
                if !unshown.is_visible().unwrap_or(true) {
                    let _ = unshown.show();
                }
            });
            let handle = app.handle().clone();
            let tracked = main.clone();
            main.on_window_event(move |event| match event {
                tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => remember_place(&tracked),
                tauri::WindowEvent::Destroyed => handle.exit(0),
                _ => {}
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![app_info, paths_exist, window_drag, window_ready, quit_app, open_guide, examples])
        .build(tauri::generate_context!())
        .expect("error while building MyOfficeWorks");
    app.run(|_handle, event| {
        if let tauri::RunEvent::Exit = event {
            store_place();
        }
    });
}
