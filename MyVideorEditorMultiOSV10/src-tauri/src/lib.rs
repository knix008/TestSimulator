pub mod ai;
pub mod desk;
pub mod disc;
pub mod ffmpeg;
pub mod files;
pub mod i18n;
pub mod instance;
pub mod media;
#[cfg(any(target_os = "linux", test))]
mod media_server;
pub mod login;
mod net;
pub mod permissions;
pub mod printing;
pub mod share;
pub mod speech;
pub mod window_state;

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Every webview in the process must share these (WebView2 refuses a second
/// environment with different arguments). Less memory: one renderer process for the whole app, the
/// GPU and network services inside the browser process. Media plays without a click first (preview,
/// export). The first switch keeps the defaults the webview library sets when none are given.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
--enable-features=NetworkServiceInProcess2,NetworkServiceInProcess \
--process-per-site --renderer-process-limit=1 --in-process-gpu \
--autoplay-policy=no-user-gesture-required";

/// Popup windows. Each is an OS window of its own (label `popup-<kind>`), owned
/// by the main window: it can sit outside the main window and closes with it.
/// (src/platform/popups.js POPUPS)
const POPUP_KINDS: &[&str] = &[
    "settings", "about", "confirm", "error", "progress", "recent", "menu", "theme", "welcome", "color", "prompt", "export",
    "newvideo", "tts", "captionscript", "rendering", "missing", "ai", "share", "autovideo", "background", "print",
];

#[derive(Default)]
struct Shared {
    /// Project files given on the command line, handed to the UI once.
    startup_files: Vec<PathBuf>,
    /// Other MyVideoEditor copies that were running when this one started (instance.rs).
    other_instances: usize,
    /// The jobs of the render windows (printing: src/print/render.js), by window label: each taken once.
    render_jobs: std::collections::HashMap<String, serde_json::Value>,
    /// The render window doing a job now (closed by close_render_window or by the next job).
    render_current: Option<String>,
    /// Numbers the render windows: render-1, render-2 … (a label is never reused).
    render_seq: u64,
}

type AppState = Mutex<Shared>;

fn lock(state: &AppState) -> std::sync::MutexGuard<'_, Shared> {
    state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| tr!("작업 실행 실패: {error}", "The task failed: {error}"))?
}

/// "MyVideoEditor v1.0.1" — shown in the title bar of every window.
fn app_title(info: &tauri::PackageInfo) -> String {
    format!("MyVideoEditor v{}", info.version)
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
    }
}

#[tauri::command]
fn set_language(language: String) {
    i18n::set_english(language == "en");
}

#[tauri::command]
fn startup_files(state: tauri::State<'_, AppState>) -> Vec<PathBuf> {
    std::mem::take(&mut lock(&state).startup_files)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InstanceInfo {
    /// No other copy was running at start: this one restores the previous session and keeps it.
    first: bool,
    others: usize,
}

#[tauri::command]
fn instance_info(state: tauri::State<'_, AppState>) -> InstanceInfo {
    let others = lock(&state).other_instances;
    InstanceInfo { first: others == 0, others }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    op: String,
    done: u64,
    total: u64,
}

/// Progress of a long file operation, for the main window's progress popup.
fn reporter(app: &AppHandle, op: String) -> impl FnMut(u64, u64) {
    let app = app.clone();
    let mut last = std::time::Instant::now() - std::time::Duration::from_secs(1);
    move |done, total| {
        // At most ~20 events per second, plus the final one.
        if done == total || last.elapsed().as_millis() >= 50 {
            last = std::time::Instant::now();
            let progress = Progress { op: op.clone(), done, total };
            let _ = app.emit("io-progress", progress);
        }
    }
}

#[tauri::command]
async fn read_text_file(app: AppHandle, path: PathBuf, op: String) -> Result<String, String> {
    blocking(move || files::read_text(&path, reporter(&app, op))).await
}

#[tauri::command]
async fn write_text_file(app: AppHandle, path: PathBuf, content: String, op: String) -> Result<(), String> {
    blocking(move || files::write_with_progress(&path, content.as_bytes(), reporter(&app, op))).await
}

/// Reads a binary file as base64 (pictures).
#[tauri::command]
async fn read_base64_file(app: AppHandle, path: PathBuf, op: String) -> Result<String, String> {
    use base64::Engine;
    blocking(move || {
        let bytes = files::read_with_progress(&path, reporter(&app, op))?;
        Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
    })
    .await
}

#[tauri::command]
fn paths_exist(paths: Vec<PathBuf>) -> Vec<bool> {
    paths.iter().map(|path| path.exists()).collect()
}

/// Where data files live (tests point this elsewhere).
fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("MYVIDEOEDITOR_DATA_DIR") {
        return Ok(PathBuf::from(dir));
    }
    app.path()
        .app_data_dir()
        .map_err(|error| tr!("데이터 폴더를 찾을 수 없습니다: {error}", "The data folder was not found: {error}"))
}

fn background_dir(app: &AppHandle) -> Result<PathBuf, String> {
    data_dir(app).map(|dir| dir.join("background"))
}

fn clear_dir(dir: &Path, keep: Option<&Path>) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if Some(entry.path().as_path()) != keep {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

/// Copies an image (any size) into the app's data folder so the background
/// survives the original being moved, and returns the copy's path.
#[tauri::command]
async fn import_background(app: AppHandle, path: PathBuf, op: String) -> Result<PathBuf, String> {
    let dir = background_dir(&app)?;
    let _ = app.asset_protocol_scope().allow_directory(&dir, true);
    let handle = app.clone();
    blocking(move || {
        let extension = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_else(|| "img".into());
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        let target = dir.join(format!("background-{stamp}.{extension}"));
        files::copy_with_progress(&path, &target, reporter(&handle, op))?;
        clear_dir(&dir, Some(&target));
        Ok(target)
    })
    .await
}

#[tauri::command]
fn remove_background(app: AppHandle) -> Result<(), String> {
    clear_dir(&background_dir(&app)?, None);
    Ok(())
}

/// Lets the page load a background image kept in the data folder.
#[tauri::command]
fn allow_background(app: AppHandle, path: PathBuf) -> bool {
    path.is_file() && app.asset_protocol_scope().allow_file(&path).is_ok()
}

// ───────────────────────── media

fn media_dir(app: &AppHandle) -> Result<PathBuf, String> {
    data_dir(app).map(|dir| dir.join("media"))
}

/// A header of a raw-body request, URI-decoded (the page encodes it).
fn header(request: &tauri::ipc::Request<'_>, name: &str) -> Result<String, String> {
    request
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(media::percent_decode)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("missing {name} header"))
}

/// The raw request body (the page sends a Uint8Array / ArrayBuffer, never a JSON array).
fn raw_body<'a>(request: &'a tauri::ipc::Request<'_>) -> Result<&'a [u8], String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => Ok(bytes),
        tauri::ipc::InvokeBody::Json(_) => Err("expected binary data".into()),
    }
}

/// Lets the page play these media files (asset protocol, `convertFileSrc`); for each path,
/// whether it is an existing file (and so now allowed).
#[tauri::command]
fn allow_media(app: AppHandle, paths: Vec<PathBuf>) -> Vec<bool> {
    let scope = app.asset_protocol_scope();
    paths.iter().map(|path| path.is_file() && scope.allow_file(path).is_ok()).collect()
}

/// Writes the request body to the file named by the `x-path` header (export results, possibly
/// hundreds of MB), in chunks to a temporary file that then replaces the target.
#[tauri::command]
async fn write_binary_file(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let path = PathBuf::from(header(&request, "x-path")?);
    let bytes = raw_body(&request)?;
    files::write_with_progress(&path, bytes, |_, _| {})
}

/// Keeps made media (recordings, generated sound) in the app's media folder under a new name based
/// on the `x-name` header; returns the file's path (the page may load it).
#[tauri::command]
async fn store_media(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<PathBuf, String> {
    let name = media::safe_file_name(&header(&request, "x-name").unwrap_or_else(|_| "media".into()));
    let bytes = raw_body(&request)?;
    let dir = media_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|error| tr!("폴더를 만들 수 없습니다 ({}): {error}", "Could not create the folder ({}): {error}", dir.display()))?;
    let path = media::unique_path(&dir, &name);
    files::write_with_progress(&path, bytes, |_, _| {})?;
    let _ = app.asset_protocol_scope().allow_file(&path);
    Ok(path)
}

// ───────────────────────── AI pack cache and local AI servers (ai.rs)

fn ai_dir(app: &AppHandle) -> Result<PathBuf, String> {
    data_dir(app).map(|dir| dir.join("ai"))
}

/// The cached bytes of `key` (raw body), or an empty body with `x-missing` when it is not cached.
#[tauri::command]
async fn ai_cache_get(app: AppHandle, key: String) -> Result<tauri::ipc::Response, String> {
    let dir = ai_dir(&app)?;
    blocking(move || Ok(tauri::ipc::Response::new(ai::get(&dir, &key).unwrap_or_default()))).await
}

/// Keeps the request body under the `x-key` header.
#[tauri::command]
async fn ai_cache_put(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let key = header(&request, "x-key")?;
    ai::put(&ai_dir(&app)?, &key, raw_body(&request)?)
}

#[tauri::command]
fn ai_cache_list(app: AppHandle) -> Result<Vec<ai::Entry>, String> {
    Ok(ai::list(&ai_dir(&app)?))
}

/// Deletes the entries whose key starts with `prefix` (empty: all); returns how many.
#[tauri::command]
fn ai_cache_delete(app: AppHandle, prefix: String) -> Result<usize, String> {
    Ok(ai::delete(&ai_dir(&app)?, &prefix))
}

/// A plain HTTP request to a local AI server (http:// only), for servers that refuse the app's origin.
/// `body` is text (JSON); `body_base64` binary (a sound file to transcribe).
#[tauri::command]
async fn ai_http(method: String, url: String, headers: Vec<(String, String)>, body: Option<String>, body_base64: Option<String>, timeout_secs: Option<u64>) -> Result<ai::HttpResponse, String> {
    use base64::Engine;
    let timeout = std::time::Duration::from_secs(timeout_secs.unwrap_or(300).clamp(1, 3600));
    let bytes = match (body, body_base64) {
        (_, Some(encoded)) => Some(base64::engine::general_purpose::STANDARD.decode(encoded).map_err(|error| error.to_string())?),
        (Some(text), None) => Some(text.into_bytes()),
        (None, None) => None,
    };
    blocking(move || ai::request(&method, &url, &headers, bytes.as_deref(), timeout)).await
}

// ───────────────────────── web services (net.rs)

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NetAnswer {
    status: u16,
    headers: std::collections::HashMap<String, String>,
    body_base64: String,
}
impl From<net::Answer> for NetAnswer {
    fn from(answer: net::Answer) -> Self {
        use base64::Engine;
        Self { status: answer.status, headers: answer.headers, body_base64: base64::engine::general_purpose::STANDARD.encode(answer.body) }
    }
}

#[tauri::command]
async fn net_request(method: String, url: String, headers: Vec<(String, String)>, body_base64: Option<String>, timeout_secs: Option<u64>) -> Result<NetAnswer, String> {
    use base64::Engine;
    let body = body_base64.map(|text| base64::engine::general_purpose::STANDARD.decode(text)).transpose().map_err(|e| e.to_string())?;
    let timeout = std::time::Duration::from_secs(timeout_secs.unwrap_or(60).clamp(1, 3600));
    blocking(move || net::request(&method, &url, &headers, body, timeout)).await.map(NetAnswer::from)
}

/// Fetches a file from an address into `dir`; `io-progress` events carry `op`.
#[tauri::command]
async fn net_download(app: AppHandle, url: String, headers: Vec<(String, String)>, dir: PathBuf, op: String) -> Result<net::Fetched, String> {
    blocking(move || net::download(&url, &headers, &dir, &op, reporter(&app, op.clone()))).await
}

/// Sends a file (or `length` bytes of it from `from`) as the body of a request.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn net_upload(app: AppHandle, method: String, url: String, headers: Vec<(String, String)>, path: PathBuf, from: u64, length: u64, op: String) -> Result<NetAnswer, String> {
    blocking(move || net::upload(&method, &url, &headers, &net::Upload { path: &path, from, length }, &op, reporter(&app, op.clone()))).await.map(NetAnswer::from)
}

/// Signing in: an address on this computer for the service to answer to, and the answer.
#[tauri::command]
fn login_open() -> Result<u16, String> {
    login::open()
}

#[tauri::command]
async fn login_wait(port: u16) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || login::wait(port, std::time::Duration::from_secs(600))).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn login_stop(port: u16) {
    login::stop(port);
}

#[tauri::command]
fn net_stop(op: String) {
    net::stop(&op);
}

// ───────────────────────── FFmpeg (ffmpeg.rs)

#[tauri::command]
async fn ffmpeg_info(app: AppHandle, custom: String) -> Result<ffmpeg::Info, String> {
    let data = data_dir(&app)?;
    blocking(move || Ok(ffmpeg::info(&custom, &data))).await
}

/// Runs FFmpeg; `ffmpeg-progress` events carry the job's name and how far it is.
#[tauri::command]
async fn ffmpeg_run(app: AppHandle, job: String, args: Vec<String>, custom: String) -> Result<ffmpeg::Outcome, String> {
    let data = data_dir(&app)?;
    blocking(move || {
        let (path, _) = ffmpeg::locate(&custom, &data).ok_or_else(ffmpeg::missing)?;
        ffmpeg::run(&path, &job, &args, |progress| {
            let _ = app.emit("ffmpeg-progress", progress.clone());
        })
    })
    .await
}

#[tauri::command]
fn ffmpeg_stop(job: String, finish: bool) -> bool {
    ffmpeg::stop(&job, finish)
}

/// The next bytes of a live stream (the body); the job's name is in `x-job`. No bytes: the end.
#[tauri::command]
async fn ffmpeg_feed(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let job = header(&request, "x-job")?;
    let bytes = raw_body(&request)?.to_vec();
    blocking(move || ffmpeg::feed(&job, &bytes)).await
}

#[tauri::command]
async fn ffmpeg_probe(app: AppHandle, path: PathBuf, custom: String) -> Result<String, String> {
    let data = data_dir(&app)?;
    blocking(move || {
        let (ffmpeg, _) = ffmpeg::locate(&custom, &data).ok_or_else(ffmpeg::missing)?;
        ffmpeg::probe(&ffmpeg, &path)
    })
    .await
}

#[tauri::command]
async fn ffmpeg_devices(app: AppHandle, custom: String) -> Result<Vec<ffmpeg::Device>, String> {
    let data = data_dir(&app)?;
    blocking(move || ffmpeg::locate(&custom, &data).map(|(path, _)| ffmpeg::devices(&path)).ok_or_else(ffmpeg::missing)).await
}

#[tauri::command]
async fn ffmpeg_download(app: AppHandle, op: String) -> Result<PathBuf, String> {
    let data = data_dir(&app)?;
    blocking(move || ffmpeg::download(&data, reporter(&app, op))).await
}

#[tauri::command]
fn ffmpeg_remove(app: AppHandle) -> Result<(), String> {
    ffmpeg::remove_download(&data_dir(&app)?);
    Ok(())
}

// ───────────────────────── files of the tools

fn scratch_dir(app: &AppHandle) -> Result<PathBuf, String> {
    data_dir(app).map(|dir| dir.join("scratch"))
}

/// A new path in the app's scratch folder (conversion steps, previews); the page may load it.
#[tauri::command]
fn scratch_path(app: AppHandle, name: String) -> Result<PathBuf, String> {
    let dir = scratch_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let _ = app.asset_protocol_scope().allow_directory(&dir, true);
    Ok(desk::free_name(&dir, &name))
}

/// Removes a file of the scratch folder (nothing else can be removed this way).
#[tauri::command]
fn scratch_remove(app: AppHandle, path: PathBuf) -> Result<(), String> {
    if path.parent() == Some(scratch_dir(&app)?.as_path()) {
        let _ = std::fs::remove_file(&path);
    }
    Ok(())
}

/// A path in `dir` that does not exist yet, named `name`.
#[tauri::command]
fn free_path(dir: PathBuf, name: String) -> Result<PathBuf, String> {
    std::fs::create_dir_all(&dir).map_err(|error| tr!("폴더를 만들 수 없습니다 ({}): {error}", "Could not create the folder ({}): {error}", dir.display()))?;
    Ok(desk::free_name(&dir, &name))
}

#[tauri::command]
fn file_size(path: PathBuf) -> u64 {
    path.metadata().map(|m| m.len()).unwrap_or(0)
}

/// The size of a file, or of everything in a folder.
#[tauri::command]
async fn folder_size(path: PathBuf) -> Result<u64, String> {
    blocking(move || Ok(desk::size_of(&path))).await
}

/// The user's own folder for results: video, picture or music.
#[tauri::command]
fn media_folder(app: AppHandle, kind: String) -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("MYVIDEOEDITOR_DATA_DIR") {
        return Ok(PathBuf::from(dir).join("results"));
    }
    let paths = app.path();
    let dir = match kind.as_str() {
        "image" => paths.picture_dir(),
        "audio" => paths.audio_dir(),
        "document" => paths.document_dir(),
        _ => paths.video_dir(),
    };
    dir.or_else(|_| paths.home_dir()).map(|d| d.join("MyVideoEditor")).map_err(|e| e.to_string())
}

#[tauri::command]
async fn scan_media(app: AppHandle, dirs: Vec<PathBuf>, extensions: Vec<String>, recursive: bool) -> Result<Vec<desk::FoundFile>, String> {
    for dir in &dirs {
        let _ = app.asset_protocol_scope().allow_directory(dir, recursive);
    }
    blocking(move || Ok(desk::scan(&dirs, &extensions, recursive, 20_000))).await
}

#[tauri::command]
fn screens(app: AppHandle) -> Vec<desk::Screen> {
    let primary = app.primary_monitor().ok().flatten().map(|m| *m.position());
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| desk::Screen { name: m.name().cloned().unwrap_or_default(), x: m.position().x, y: m.position().y, width: m.size().width, height: m.size().height, scale: m.scale_factor(), primary: Some(*m.position()) == primary })
        .collect()
}

/// The pointer and what is pressed now (the recorder, while it shows clicks or keys).
#[tauri::command]
fn input_state(app: AppHandle, keys: bool) -> desk::Input {
    let position = app.cursor_position().unwrap_or_default();
    let (buttons, keys, supported) = desk::pressed(keys);
    desk::Input { x: position.x, y: position.y, buttons, keys, supported }
}

/// What the held shortcuts are called in the page.
static SHORTCUTS: std::sync::Mutex<Vec<(tauri_plugin_global_shortcut::Shortcut, String)>> = std::sync::Mutex::new(Vec::new());

fn shortcuts() -> std::sync::MutexGuard<'static, Vec<(tauri_plugin_global_shortcut::Shortcut, String)>> {
    SHORTCUTS.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Lets go of the shortcuts held before and takes `wanted` (name, keys): they work while another
/// program is in front and arrive as `shortcut` events. Answers the names the system refused.
#[tauri::command]
fn shortcuts_hold(app: AppHandle, wanted: Vec<(String, String)>) -> Vec<String> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    shortcuts_release(app.clone());
    let mut failed = Vec::new();
    for (name, keys) in wanted {
        match keys.parse::<tauri_plugin_global_shortcut::Shortcut>() {
            Ok(shortcut) if app.global_shortcut().register(shortcut).is_ok() => shortcuts().push((shortcut, name)),
            _ => failed.push(name),
        }
    }
    failed
}

#[tauri::command]
fn shortcuts_release(app: AppHandle) {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let held = std::mem::take(&mut *shortcuts());
    for (shortcut, _) in held {
        let _ = app.global_shortcut().unregister(shortcut);
    }
}

fn shortcut_pressed(app: &AppHandle, shortcut: &tauri_plugin_global_shortcut::Shortcut, event: tauri_plugin_global_shortcut::ShortcutEvent) {
    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
        let name = shortcuts().iter().find(|(held, _)| held == shortcut).map(|(_, name)| name.clone());
        if let Some(name) = name {
            let _ = app.emit("shortcut", serde_json::json!({ "name": name }));
        }
    }
}

// ───────────────────────── discs (disc.rs)

#[tauri::command]
async fn disc_drives() -> Result<Vec<disc::Drive>, String> {
    blocking(disc::drives).await
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiscJob {
    /// data · video (a DVD-Video folder) · audio (raw CD sound) · image
    kind: String,
    paths: Vec<PathBuf>,
    label: String,
    drive: String,
    speed: u32,
    verify: bool,
    eject: bool,
}

#[tauri::command]
async fn disc_burn(job: DiscJob) -> Result<(), String> {
    let how = disc::How { speed: job.speed, verify: job.verify, eject: job.eject };
    blocking(move || match job.kind.as_str() {
        "image" => disc::burn_image(&job.drive, job.paths.first().ok_or("no image")?, how),
        "audio" => {
            for path in &job.paths {
                disc::pad_sectors(path)?;
            }
            disc::burn_audio(&job.drive, &disc::List::new(&job.paths)?.0, how)
        }
        kind => disc::burn_files(&job.drive, &disc::List::new(&job.paths)?.0, &disc::volume_name(&job.label), kind == "video", how),
    })
    .await
}

#[tauri::command]
async fn disc_image(paths: Vec<PathBuf>, label: String, video: bool, out: PathBuf) -> Result<(), String> {
    blocking(move || disc::make_image(&disc::List::new(&paths)?.0, &disc::volume_name(&label), video, &out)).await
}

/// What a DVD-Video disc is like; `vobs` are program streams FFmpeg made with `-f dvd`.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct DvdJob {
    vobs: Vec<PathBuf>,
    label: String,
    pal: bool,
    wide: bool,
    chapter_minutes: u32,
    repeat: bool,
    #[serde(default)]
    menu_plays: bool,
    #[serde(default)]
    pages: Vec<DvdPage>,
    out: PathBuf,
}

/// What a Blu-ray disc is like; `videos` are M2TS files FFmpeg made.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct BdJob {
    videos: Vec<PathBuf>,
    label: String,
    format: u8,
    rate: u8,
    surround: bool,
    chapter_minutes: u32,
    repeat: bool,
    menu_plays: bool,
    pages: Vec<DvdPage>,
    out: PathBuf,
}

/// The streams of a disc as the crate takes them, and the pages of its menu.
type DiscParts = (Vec<Box<dyn myvideoeditor_disc::Source>>, Vec<myvideoeditor_disc::dvd::Page>, Vec<PathBuf>);

fn disc_parts(videos: &[PathBuf], pages: &[DvdPage]) -> Result<DiscParts, String> {
    use myvideoeditor_disc::{dvd, menu, FileSource, Source};
    let open = |path: &PathBuf| FileSource::open(path).map(|f| Box::new(f) as Box<dyn Source>).map_err(|error| format!("{}: {error}", path.display()));
    let button = |&[x, y, w, h, title, chapter, page]: &[u16; 7]| menu::Button { x, y, w, h, to: if page > 0 { menu::Target::Page(page as u8) } else { menu::Target::Title(title as u8, chapter as u8) } };
    let streams = videos.iter().map(open).collect::<Result<Vec<_>, _>>()?;
    let made = pages.iter().map(|p| Ok(dvd::Page { stream: open(&p.vob)?, buttons: p.buttons.iter().map(button).collect() })).collect::<Result<Vec<_>, String>>()?;
    Ok((streams, made, videos.iter().cloned().chain(pages.iter().map(|p| p.vob.clone())).collect()))
}

/// A page of the menu: its program stream, and the buttons as [x, y, w, h, title, chapter, page]
/// (a page above 0 turns to it, otherwise the title starts at the chapter).
#[derive(serde::Deserialize)]
struct DvdPage {
    vob: PathBuf,
    buttons: Vec<[u16; 7]>,
}

/// A fault of the disc crate in the user's language; `names` are the streams it counted.
fn disc_error(error: myvideoeditor_disc::Error, names: &[PathBuf]) -> String {
    use myvideoeditor_disc::Error;
    match error {
        Error::Unfit(n) => tr!("디스크로 만들 수 없는 파일입니다: {}", "This file cannot go on the disc: {}", names.get(n).map(|p| p.display().to_string()).unwrap_or_default()),
        Error::Empty => tr!("구울 파일이 없습니다.", "There are no files to burn."),
        Error::TooLong => tr!("동영상이 디스크 한 장에 담기에 너무 깁니다.", "The videos are too long for one disc."),
        Error::Io(error) => error.to_string(),
    }
}

/// Makes the image of a DVD-Video disc; tells `ffmpeg-progress` how far it is (`seconds` = 0 … 1).
#[tauri::command]
async fn dvd_image(app: AppHandle, job: DvdJob) -> Result<(), String> {
    blocking(move || {
        use myvideoeditor_disc::{dvd, now};
        let options = dvd::Options { pal: job.pal, wide: job.wide, chapter_minutes: job.chapter_minutes, repeat: job.repeat, menu_plays: job.menu_plays };
        let (mut vobs, mut pages, names) = disc_parts(&job.vobs, &job.pages)?;
        let mut out = std::io::BufWriter::with_capacity(1 << 20, std::fs::File::create(&job.out).map_err(|error| error.to_string())?);
        dvd::make_image(&mut vobs, &mut pages, &disc::volume_name(&job.label), &options, &mut out, now(), |part| {
            let _ = app.emit("ffmpeg-progress", ffmpeg::Progress { job: "dvd".into(), seconds: part, ..Default::default() });
        })
        .map_err(|error| disc_error(error, &names))
    })
    .await
}

/// Where an installed office suite keeps its converter, if there is one.
fn office_program() -> Option<PathBuf> {
    let name = if cfg!(windows) { "soffice.com" } else { "soffice" };
    let mut places: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).map(|d| d.join(name)).collect()).unwrap_or_default();
    for root in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(dir) = std::env::var_os(root) {
            places.push(PathBuf::from(dir).join("LibreOffice").join("program").join(name));
        }
    }
    places.extend(["/Applications/LibreOffice.app/Contents/MacOS/soffice", "/usr/lib/libreoffice/program/soffice", "/opt/libreoffice/program/soffice", "/snap/bin/libreoffice"].map(PathBuf::from));
    places.into_iter().find(|p| p.is_file())
}

/// Turns a document (Word, Excel, PowerPoint …) into a PDF with the office suite on this computer; none: "office.none".
#[tauri::command]
async fn office_to_pdf(app: AppHandle, path: PathBuf) -> Result<PathBuf, String> {
    blocking(move || {
        let program = office_program().ok_or("office.none")?;
        let dir = scratch_dir(&app)?.join(format!("office-{}", std::process::id()));
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        // A profile of its own: a window of the suite that is open already would take the order and do nothing.
        let profile = tauri::Url::from_file_path(dir.join("profile")).map_err(|()| "profile")?;
        let done = ffmpeg::quiet(program).arg(format!("-env:UserInstallation={profile}")).args(["--headless", "--norestore", "--convert-to", "pdf", "--outdir"]).arg(&dir).arg(&path).output().map_err(|e| e.to_string())?;
        let made = dir.join(format!("{}.pdf", path.file_stem().unwrap_or_default().to_string_lossy()));
        if !made.is_file() {
            return Err(String::from_utf8_lossy(&done.stderr).trim().to_string());
        }
        let out = desk::free_name(&scratch_dir(&app)?, &made.file_name().unwrap_or_default().to_string_lossy());
        std::fs::rename(&made, &out).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_dir_all(&dir);
        Ok(out)
    })
    .await
}

/// Makes the image of a Blu-ray disc, as `dvd_image`.
#[tauri::command]
async fn bd_image(app: AppHandle, job: BdJob) -> Result<(), String> {
    blocking(move || {
        use myvideoeditor_disc::{bd, now};
        let options = bd::Options { format: job.format, rate: job.rate, surround: job.surround, chapter_minutes: job.chapter_minutes, repeat: job.repeat, menu_plays: job.menu_plays };
        let (mut videos, mut pages, names) = disc_parts(&job.videos, &job.pages)?;
        let mut out = std::io::BufWriter::with_capacity(1 << 20, std::fs::File::create(&job.out).map_err(|error| error.to_string())?);
        bd::make_image(&mut videos, &mut pages, &disc::volume_name(&job.label), &options, &mut out, now(), |part| {
            let _ = app.emit("ffmpeg-progress", ffmpeg::Progress { job: "bd".into(), seconds: part, ..Default::default() });
        })
        .map_err(|error| disc_error(error, &names))
    })
    .await
}

/// Copies the disc in a drive into an ISO file; `ffmpeg-progress` (job "copy") tells the bytes so far.
#[tauri::command]
async fn disc_read(app: AppHandle, drive: String, name: String, out: PathBuf) -> Result<(), String> {
    blocking(move || {
        disc::read_image(&drive, &name, &out, |size| {
            let _ = app.emit("ffmpeg-progress", ffmpeg::Progress { job: "copy".into(), size, ..Default::default() });
        })
    })
    .await
}

/// Joins the tracks of an audio CD into one BIN file, each filled up to a whole CD sector.
#[tauri::command]
async fn disc_join(paths: Vec<PathBuf>, out: PathBuf) -> Result<(), String> {
    blocking(move || {
        let text = |error: std::io::Error| error.to_string();
        let mut all = std::io::BufWriter::new(std::fs::File::create(&out).map_err(text)?);
        for path in &paths {
            disc::pad_sectors(path)?;
            std::io::copy(&mut std::fs::File::open(path).map_err(text)?, &mut all).map_err(text)?;
        }
        std::io::Write::flush(&mut all).map_err(text)
    })
    .await
}

#[tauri::command]
async fn disc_erase(drive: String, quick: bool) -> Result<(), String> {
    blocking(move || disc::erase(&drive, quick)).await
}

/// A bundled sample media file (`samples/media/<name>`): its path, now loadable by the page.
#[tauri::command]
fn sample_media_path(app: AppHandle, name: String) -> Result<PathBuf, String> {
    let path = media::sample_path(app.path().resource_dir().ok(), &name)
        .ok_or_else(|| tr!("예제 미디어를 찾을 수 없습니다: {name}", "The sample media was not found: {name}"))?;
    let _ = app.asset_protocol_scope().allow_file(&path);
    Ok(path)
}

/// The operating system's voices for text to speech: [{ id, name, lang }].
#[tauri::command]
async fn list_voices() -> Result<Vec<speech::Voice>, String> {
    blocking(speech::voices).await
}

/// Speaks `text` into a new WAV file in the media folder and returns its path (loadable by the page).
/// `voice` is a voice id from list_voices ("" = the default voice); `rate` is -10 … 10.
#[tauri::command]
async fn speak_to_file(app: AppHandle, text: String, voice: String, rate: f64) -> Result<PathBuf, String> {
    if text.trim().is_empty() {
        return Err(tr!("읽을 글이 없습니다.", "There is no text to speak."));
    }
    let dir = media_dir(&app)?;
    let path = blocking(move || {
        std::fs::create_dir_all(&dir).map_err(|error| tr!("폴더를 만들 수 없습니다 ({}): {error}", "Could not create the folder ({}): {error}", dir.display()))?;
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        let path = media::unique_path(&dir, &format!("speech-{stamp}.wav"));
        let rate = if rate.is_finite() { rate.round().clamp(-10.0, 10.0) as i32 } else { 0 };
        if let Err(error) = speech::speak(&text, &voice, rate, &path) {
            let _ = std::fs::remove_file(&path);
            return Err(error);
        }
        if !path.is_file() {
            return Err(tr!("음성 파일이 만들어지지 않았습니다.", "No speech file was made."));
        }
        Ok(path)
    })
    .await?;
    let _ = app.asset_protocol_scope().allow_file(&path);
    Ok(path)
}

/// Shows a file in the system's file manager (an exported video).
#[tauri::command]
async fn reveal_path(path: PathBuf) -> Result<(), String> {
    if !path.exists() {
        return Err(tr!("파일을 찾을 수 없습니다: {}", "The file was not found: {}", path.display()));
    }
    blocking(move || files::reveal_in_folder(&path)).await
}

/// A document installed with the program (user's guide, tutorial): its path in
/// the resource folder, or in the source tree when running from it (dev).
fn document_path(app: &AppHandle, name: &str) -> Option<PathBuf> {
    let safe = name.replace("..", "");
    let candidates = [
        app.path().resource_dir().ok().map(|dir| dir.join("docs").join(&safe)),
        Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("docs").join(&safe)),
    ];
    candidates.into_iter().flatten().find(|path| path.is_file())
}

/// Opens an installed document with the system's viewer (browser for HTML).
#[tauri::command]
async fn open_document(app: AppHandle, name: String) -> Result<PathBuf, String> {
    let path = document_path(&app, &name).ok_or_else(|| tr!("문서를 찾을 수 없습니다: {name}", "The document was not found: {name}"))?;
    let shown = path.clone();
    blocking(move || files::open_with_system(&path)).await?;
    Ok(shown)
}

/// Document windows (label `doc-<kind>`): the user's guide and the tutorial document (src/viewer.js). Each is an ordinary resizable window with the system title bar, not owned by the main
/// window (it can go behind it and has its own taskbar button); the app ends with the main window anyway.
const DOC_KINDS: &[&str] = &["guide", "tutorial"];

/// Opens the document window of `kind`, or brings it back when it is already open. The page shows
/// it once drawn (popup_ready); its place and size are remembered (window-state.doc-<kind>.json).
#[tauri::command]
async fn open_doc_window(app: AppHandle, kind: String, title: String, width: f64, height: f64, dark: Option<bool>) -> Result<(), String> {
    if !DOC_KINDS.contains(&kind.as_str()) {
        return Err(format!("unknown document {kind}"));
    }
    static CREATING: Mutex<()> = Mutex::new(());
    let _guard = CREATING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let label = format!("doc-{kind}");
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    let state_path = window_state::state_file(&app).map(|path| path.with_file_name(format!("window-state.{label}.json")));
    let placement = state_path.as_deref().and_then(|path| window_state::saved_placement(&app, path));
    let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
        .title(title)
        .decorations(true)
        .resizable(true)
        .maximizable(true)
        .minimizable(true)
        .min_inner_size(640.0, 420.0)
        .theme(dark.map(|dark| if dark { tauri::Theme::Dark } else { tauri::Theme::Light }))
        .visible(false)
        .additional_browser_args(BROWSER_ARGS);
    let builder = match placement {
        Some((state, scale)) => builder
            .position(f64::from(state.x) / scale, f64::from(state.y) / scale)
            .inner_size(f64::from(state.width) / scale, f64::from(state.height) / scale)
            .maximized(state.maximized),
        None => builder.inner_size(width.clamp(640.0, 4000.0), height.clamp(420.0, 3000.0)).center(),
    };
    let window = builder.build().map_err(|error| error.to_string())?;
    if let Some(path) = state_path {
        window_state::track(&window, path);
    }
    // Shown by the page once drawn; if the page never says so (a load error), shown anyway.
    let late = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(4));
        if !late.is_visible().unwrap_or(true) {
            let _ = late.show();
        }
    });
    Ok(())
}

/// Opens a web address or a file with the system (links in the documents and the About window).
#[tauri::command]
async fn open_external(target: String) -> Result<(), String> {
    let lower = target.to_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:") || Path::new(&target).exists()) {
        return Err(tr!("열 수 없는 주소입니다: {target}", "This address cannot be opened: {target}"));
    }
    blocking(move || files::open_with_system(Path::new(&target))).await
}

// ───────────────────────── printing (the print window, popup "print"; src/print/)

/// The system print dialog for the calling window (a render window, where there is no printer list).
#[tauri::command]
fn print_window(window: WebviewWindow) -> Result<(), String> {
    window.print().map_err(|error| tr!("인쇄를 시작할 수 없습니다: {error}", "Could not start printing: {error}"))
}

/// The printers of this computer (none: the print window uses the system dialog).
#[tauri::command]
async fn list_printers() -> Result<printing::PrinterList, String> {
    blocking(|| Ok(printing::printers())).await
}

/// Prints the calling window's pages straight to a printer, with no dialog.
#[tauri::command]
async fn print_direct(window: WebviewWindow, job: printing::PrintJob) -> Result<(), String> {
    printing::print(&window, job).await
}

/// The calling window's pages as a PDF file.
#[tauri::command]
async fn print_pages_to_pdf(window: WebviewWindow, job: printing::PrintJob, path: String) -> Result<(), String> {
    printing::print_to_pdf(&window, job, path).await
}

/// Closes the render window doing a job, if any.
fn close_current_render(app: &AppHandle, state: &AppState) {
    let current = lock(state).render_current.take();
    if let Some(label) = current {
        lock(state).render_jobs.remove(&label);
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.destroy();
        }
    }
}

/// Opens a render window for a print job (src/print/render.js lays the document out in sheets and
/// prints them). `job.mode`: "direct" (straight to `job.printer`, no dialog) and "pdf" (a file at
/// `job.path`) in a window that is shown — a hidden WebView2 barely lays out — but sits off every
/// screen without a taskbar button; "dialog": an ordinary window in the middle of the screen with
/// the pages and the system print dialog. The page answers the main window with `render-done`.
#[tauri::command]
async fn open_render_window(app: AppHandle, state: tauri::State<'_, AppState>, job: serde_json::Value, dark: Option<bool>) -> Result<(), String> {
    close_current_render(&app, &state);
    let dialog = job.get("mode").and_then(|mode| mode.as_str()) == Some("dialog");
    let title = job.get("title").and_then(|title| title.as_str()).filter(|title| !title.is_empty()).map(str::to_string).unwrap_or_else(|| app_title(app.package_info()));
    let label = {
        let mut shared = lock(&state);
        shared.render_seq += 1;
        let label = format!("render-{}", shared.render_seq);
        shared.render_jobs.insert(label.clone(), job);
        shared.render_current = Some(label.clone());
        label
    };
    let mut builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html?render=1".into()))
        .title(title)
        .additional_browser_args(BROWSER_ARGS);
    builder = if dialog {
        builder
            .decorations(true)
            .resizable(true)
            .inner_size(980.0, 860.0)
            .min_inner_size(480.0, 360.0)
            .center()
            .theme(dark.map(|dark| if dark { tauri::Theme::Dark } else { tauri::Theme::Light }))
            .visible(false)
    } else {
        builder
            .decorations(false)
            .skip_taskbar(true)
            .focused(false)
            .position(-30000.0, -30000.0)
            .inner_size(900.0, 1000.0)
            .visible(true)
    };
    if let Err(error) = builder.build() {
        let mut shared = lock(&state);
        shared.render_jobs.remove(&label);
        shared.render_current = None;
        return Err(error.to_string());
    }
    Ok(())
}

/// A render window takes its job (once).
#[tauri::command]
fn take_render_job(window: WebviewWindow, state: tauri::State<'_, AppState>) -> Option<serde_json::Value> {
    lock(&state).render_jobs.remove(window.label())
}

/// Closes the render window doing a job (printed, saved, or failed).
#[tauri::command]
fn close_render_window(app: AppHandle, state: tauri::State<'_, AppState>) {
    close_current_render(&app, &state);
}

/// Per popup kind: the label of the window that owns it (see open_popup's `owner`).
static POPUP_OWNERS: Mutex<Option<std::collections::HashMap<String, String>>> = Mutex::new(None);

fn popup_owner(kind: &str) -> String {
    let guard = POPUP_OWNERS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.as_ref().and_then(|map| map.get(kind).cloned()).unwrap_or_else(|| "main".to_string())
}

fn set_popup_owner(kind: &str, owner: &str) {
    let mut guard = POPUP_OWNERS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.get_or_insert_with(Default::default).insert(kind.to_string(), owner.to_string());
}

/// Opens a popup window at (x, y) logical screen pixels, or brings it back.
/// It is shown by `popup_ready` / `place_popup` once drawn, so it never flashes
/// empty. Async: creating a window from a synchronous command deadlocks on Windows.
///
/// `owner`: the window the popup belongs to (default "main"). A document window prints through the
/// print popup owned by that window, so the print window stays in front of the document (an owned
/// window brings its owner forward on Windows). A popup that exists with another owner is made again.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn open_popup(app: AppHandle, kind: String, x: f64, y: f64, width: f64, height: f64, show: Option<bool>, owner: Option<String>) -> Result<(), String> {
    if !POPUP_KINDS.contains(&kind.as_str()) {
        return Err(format!("unknown popup {kind}"));
    }
    // One request at a time: two requests for a popup that is still being created
    // would otherwise both try to create it.
    static CREATING: Mutex<()> = Mutex::new(());
    let _guard = CREATING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let label = format!("popup-{kind}");
    let owner = owner.filter(|o| !o.is_empty() && app.get_webview_window(o).is_some()).unwrap_or_else(|| "main".to_string());
    if popup_owner(&kind) != owner {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.destroy();
            // destroy() frees the label a moment later: building it again at once fails ("already exists").
            for _ in 0..80 {
                if app.get_webview_window(&label).is_none() {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
        }
    }
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.set_size(tauri::LogicalSize::new(width, height));
        let _ = window.set_position(tauri::LogicalPosition::new(x, y));
        let _ = app.emit_to(label.as_str(), "popup-refresh", kind.clone());
        if show.unwrap_or(true) && kind != "menu" {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        return Ok(());
    }
    let mut builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
        .title(app_title(app.package_info()))
        .decorations(false)
        // GTK ignores a new size for a window that cannot be resized; without a frame nobody can drag it anyway.
        .resizable(cfg!(target_os = "linux"))
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .shadow(true)
        .visible(false)
        .focused(show.unwrap_or(true))
        .position(x, y)
        .inner_size(width, height)
        .additional_browser_args(BROWSER_ARGS);
    if kind == "menu" || kind == "progress" || kind == "rendering" || kind == "theme" {
        builder = builder.always_on_top(true);
    }
    // A menu holds its open submenus as panels side by side (popup.js): the window is transparent
    // and each panel draws its own shadow. macOS needs Tauri's private API for that and keeps an
    // opaque window.
    #[cfg(not(target_os = "macos"))]
    if kind == "menu" {
        builder = builder.transparent(true).shadow(false);
    } else {
        // Transparent and without the system shadow at first: the 3D show effect (popup.js, Settings ›
        // Popups) turns the window itself, not its content inside a still frame. The page gives the
        // window its shadow back once it is in place (and takes it away again before it closes).
        builder = builder.transparent(true).shadow(false);
    }
    if let Some(parent) = app.get_webview_window(&owner).or_else(|| app.get_webview_window("main")) {
        builder = builder.parent(&parent).map_err(|error| error.to_string())?;
    }
    builder.build().map_err(|error| error.to_string())?;
    set_popup_owner(&kind, &owner);
    Ok(())
}

/// Moves (`edge` = None) or resizes the window with the mouse, from a press in the page (the menu bar's
/// empty area, the resize grip). On Windows this asks the system move / size loop directly
/// (WM_SYSCOMMAND SC_MOVE / SC_SIZE): the loop then starts from where the cursor is. (tao's
/// start_dragging posts WM_NCLBUTTONDOWN with a wrong cursor position, so the window jumped
/// when the drag began and a resize from the grip often did not start.)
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
        // SC_MOVE | HTCAPTION and SC_SIZE | WMSZ_*: the "mouse" variants of the commands.
        let command = match edge.as_deref() {
            None => 0xF012,
            Some("West") => 0xF001,
            Some("East") => 0xF002,
            Some("North") => 0xF003,
            Some("NorthWest") => 0xF004,
            Some("NorthEast") => 0xF005,
            Some("South") => 0xF006,
            Some("SouthWest") => 0xF007,
            Some(_) => 0xF008, // SouthEast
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
        use tauri_runtime::ResizeDirection;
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
        window.as_ref().window().start_resize_dragging(direction).map_err(|error| error.to_string())
    }
}

/// The page's smallest size (logical px), set by the page from its measured title row and toolbar.
static MIN_PAGE_SIZE: Mutex<Option<(f64, f64)>> = Mutex::new(None);
/// The frameless window's invisible resize border (outer − inner, logical px), last seen while not maximized.
static FRAME_EXTRA: Mutex<(f64, f64)> = Mutex::new((0.0, 0.0));

/// Sets the main window's minimum to the page's measured need. On a frameless Windows window the
/// OS minimum binds the OUTER rect (with the invisible 8 px borders), so the border is added:
/// otherwise an edge drag stops 16 px under the need and the window jumps back (the flicker).
#[tauri::command]
fn window_min_size(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    let width = width.max(1.0);
    let height = height.max(1.0);
    *MIN_PAGE_SIZE.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = Some((width, height));
    let (extra_w, extra_h) = frame_extra(&window);
    window
        .set_min_size(Some(tauri::LogicalSize::new(width + extra_w, height + extra_h)))
        .map_err(|error| error.to_string())?;
    hold_min_size(&window);
    Ok(())
}

fn frame_extra(window: &WebviewWindow) -> (f64, f64) {
    let mut stored = FRAME_EXTRA.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if !window.is_maximized().unwrap_or(false) && !window.is_minimized().unwrap_or(false) {
        if let (Ok(outer), Ok(inner), Ok(scale)) = (window.outer_size(), window.inner_size(), window.scale_factor()) {
            *stored = (
                f64::from(outer.width.saturating_sub(inner.width)) / scale,
                f64::from(outer.height.saturating_sub(inner.height)) / scale,
            );
        }
    }
    *stored
}

/// Grows the window back to the minimum when something other than an edge drag (Snap, SetWindowPos,
/// a smaller saved size) made it smaller; the OS minimum alone does not hold those.
fn hold_min_size(window: &WebviewWindow) {
    let Some((min_w, min_h)) = *MIN_PAGE_SIZE.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) else { return };
    if window.is_maximized().unwrap_or(false) || window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let (Ok(inner), Ok(scale)) = (window.inner_size(), window.scale_factor()) else { return };
    let size = inner.to_logical::<f64>(scale);
    if size.width + 0.5 < min_w || size.height + 0.5 < min_h {
        let _ = window.set_size(tauri::LogicalSize::new(size.width.max(min_w), size.height.max(min_h)));
    }
}

/// Called by a popup page once it has drawn itself.
#[tauri::command]
fn popup_ready(window: WebviewWindow) {
    let _ = window.show();
    let _ = window.set_focus();
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Placement {
    x: f64,
    y: f64,
}

/// Sizes the calling popup to its content and places it at (x, y) — logical
/// screen pixels — so that it is entirely on the monitor's work area, whatever
/// the size of the main window. When there is no room below, it opens above
/// `flip_y` (the top of the button that opened it).
#[tauri::command]
fn place_popup(window: WebviewWindow, x: f64, y: f64, width: f64, height: f64, flip_y: Option<f64>, show: Option<bool>) -> Result<Placement, String> {
    let monitors = window.available_monitors().map_err(|error| error.to_string())?;
    let monitor = monitors
        .iter()
        .find(|m| {
            let scale = m.scale_factor();
            let (p, s) = (m.position(), m.size());
            let (px, py) = (x * scale, y * scale);
            px >= f64::from(p.x) && px < f64::from(p.x) + f64::from(s.width) && py >= f64::from(p.y) && py < f64::from(p.y) + f64::from(s.height)
        })
        .or(monitors.first());
    let (mut px, mut py, pw, ph, scale) = match monitor {
        Some(m) => {
            let scale = m.scale_factor();
            (x * scale, y * scale, width * scale, height * scale, scale)
        }
        None => (x, y, width, height, 1.0),
    };
    if let Some(m) = monitor {
        let area = m.work_area();
        let (left, top) = (f64::from(area.position.x), f64::from(area.position.y));
        let (right, bottom) = (left + f64::from(area.size.width), top + f64::from(area.size.height));
        if px + pw > right {
            px = (right - pw).max(left);
        }
        px = px.max(left);
        if py + ph > bottom {
            py = match flip_y {
                Some(flip) if flip * scale - ph >= top => flip * scale - ph,
                _ => (bottom - ph).max(top),
            };
        }
        py = py.max(top);
    }
    window.set_size(PhysicalSize::new(pw.round() as u32, ph.round() as u32)).map_err(|error| error.to_string())?;
    window.set_position(PhysicalPosition::new(px.round() as i32, py.round() as i32)).map_err(|error| error.to_string())?;
    if show.unwrap_or(true) {
        let _ = window.show();
        let _ = window.set_focus();
    }
    Ok(Placement { x: px / scale, y: py / scale })
}

/// Hides a popup but keeps it for the next time (menus open instantly that way).
#[tauri::command]
fn hide_popup(app: AppHandle, kind: String) {
    if let Some(window) = app.get_webview_window(&format!("popup-{kind}")) {
        let _ = window.hide();
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.emit_to("main", "popup-hidden", kind);
    }
}

#[tauri::command]
fn close_popup(app: AppHandle, kind: String) {
    if let Some(window) = app.get_webview_window(&format!("popup-{kind}")) {
        let _ = window.destroy();
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FatalError {
    message: String,
    location: String,
    thread: String,
    backtrace: String,
    log: Option<PathBuf>,
}

/// Serious errors (a panic anywhere in the backend) are written to crash.log
/// and shown to the user in the error popup with every detail, ready to copy.
fn install_panic_hook(app: &AppHandle) {
    let handle = app.clone();
    let log_dir = data_dir(app).ok();
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let message = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "panic".into());
        let location = info.location().map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column())).unwrap_or_default();
        let thread = std::thread::current().name().unwrap_or("unnamed").to_string();
        let backtrace = std::backtrace::Backtrace::force_capture().to_string();
        let log = log_dir.as_ref().map(|dir| dir.join("crash.log"));
        if let Some(path) = &log {
            let _ = std::fs::create_dir_all(path.parent().unwrap_or(Path::new(".")));
            let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let entry = format!("[{stamp}] thread '{thread}' panicked at {location}\n{message}\n{backtrace}\n\n");
            let _ = std::fs::OpenOptions::new().create(true).append(true).open(path).and_then(|mut file| std::io::Write::write_all(&mut file, entry.as_bytes()));
        }
        let _ = handle.emit_to("main", "fatal-error", FatalError { message, location, thread, backtrace, log });
        default(info);
    }));
}

/// Test hook for the serious-error popup (only with MYVIDEOEDITOR_TEST_COMMANDS set).
#[tauri::command]
async fn raise_test_panic() -> Result<(), String> {
    if std::env::var_os("MYVIDEOEDITOR_TEST_COMMANDS").is_none() {
        return Err("not available".into());
    }
    tauri::async_runtime::spawn(async { panic!("test panic: serious error raised on purpose") });
    Ok(())
}

/// Ends the app after the UI has handled unsaved changes.
#[tauri::command]
fn quit_app(app: AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.destroy();
    }
    app.exit(0);
}

pub fn run() {
    // Any number of copies may run; each opens its own window. Only the first one restores the
    // previous session, and later ones open their window offset (instance.rs).
    // MYVIDEOEDITOR_MULTI=1 (the E2E harness, npm start) skips the counting: every copy acts as the first.
    let instance = if std::env::var_os("MYVIDEOEDITOR_MULTI").is_none() { instance::register() } else { None };
    let others = instance.as_ref().map_or(0, |instance| instance.others);
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(shortcut_pressed).build())
        .manage(AppState::default())
        .setup(move |app| {
            install_panic_hook(app.handle());
            {
                let state = app.state::<AppState>();
                let mut shared = lock(&state);
                shared.startup_files = files::project_files(std::env::args().skip(1));
                shared.other_instances = others;
            }
            // The page may load what the app keeps in its data folder (background image, recordings,
            // speech); other media files are allowed one by one (allow_media).
            // What conversions and previews left behind last time.
            if let (0, Ok(dir)) = (others, scratch_dir(app.handle())) {
                let _ = std::fs::remove_dir_all(dir);
            }
            for dir in [background_dir(app.handle()), media_dir(app.handle())].into_iter().flatten() {
                let _ = app.asset_protocol_scope().allow_directory(&dir, true);
            }
            let state_path = window_state::state_file(app.handle());
            // First start after the installer: forget the window place, and have the page reset its preferences.
            let install_reset = state_path.as_deref().and_then(window_state::take_install_reset);
            // ...and open in the language chosen in the installer.
            let install_language = state_path.as_deref().and_then(window_state::take_install_language);
            let placement = state_path.as_deref().and_then(|path| window_state::saved_placement(app.handle(), path));
            // No system title bar: the menu bar row carries the icon, name and version (left) and the
            // minimize / maximize / close buttons (right), and is the drag area (src/app.js renderMenubar).
            // The title is still set for the taskbar and Alt+Tab.
            let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title(app_title(app.package_info()))
                .decorations(false)
                .shadow(true)
                .min_inner_size(1000.0, 600.0)
                .visible(false)
                .additional_browser_args(BROWSER_ARGS);
            let builder = match install_reset {
                Some(token) => builder.initialization_script(format!("window.__MYVIDEOEDITOR_INSTALL_RESET__ = {};", serde_json::to_string(&token).unwrap_or_default())),
                None => builder,
            };
            let builder = match install_language {
                Some(language) => builder.initialization_script(format!("window.__MYVIDEOEDITOR_INSTALL_LANGUAGE__ = '{language}';")),
                None => builder,
            };
            // The address of the server that plays media where the web view cannot (media_server.rs).
            #[cfg(target_os = "linux")]
            let builder = {
                let scope = app.asset_protocol_scope();
                match media_server::start(move |path| scope.is_allowed(path)) {
                    Ok(base) => builder.initialization_script(format!("window.__MYVIDEOEDITOR_MEDIA__ = '{base}';")),
                    Err(error) => {
                        eprintln!("media server: {error}");
                        builder
                    }
                }
            };
            let builder = match placement {
                Some((state, scale)) => builder
                    .position(f64::from(state.x) / scale, f64::from(state.y) / scale)
                    .inner_size(f64::from(state.width) / scale, f64::from(state.height) / scale)
                    // A later copy opens beside the first, not maximized over it.
                    .maximized(state.maximized && others == 0),
                None => {
                    // A first run opens within the screen, the task bar left free.
                    let room = app.primary_monitor().ok().flatten().map(|m| m.work_area().size.to_logical::<f64>(m.scale_factor()));
                    let (width, height) = room.map_or((1480.0, 900.0), |r| (r.width.min(1480.0), r.height.min(900.0)));
                    builder.inner_size(width.max(1000.0), height.max(600.0)).center()
                }
            };
            let main = builder.build()?;
            // Recording: the camera and microphone without a prompt for the app's own pages.
            permissions::grant_media(&main);
            // The page shows the window once it has drawn itself (src/app.js start). If it never runs
            // (a program built without its page, a broken WebView2), the window is shown anyway:
            // otherwise every start leaves one more invisible process behind.
            let unshown = main.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(15));
                if !unshown.is_visible().unwrap_or(true) {
                    let _ = unshown.show();
                }
            });
            if others > 0 {
                offset_window(&main, others);
            }
            if let Some(path) = state_path {
                window_state::track(&main, path);
            }
            // Closing the main window ends the app: the popups and the document windows go with it.
            let handle = app.handle().clone();
            let held = main.clone();
            main.on_window_event(move |event| match event {
                tauri::WindowEvent::Destroyed => {
                    share::stop_all();
                    ffmpeg::stop_all();
                    handle.exit(0)
                }
                tauri::WindowEvent::Resized(_) => hold_min_size(&held),
                _ => {}
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            net_request,
            net_download,
            net_upload,
            net_stop,
            login_open,
            login_wait,
            login_stop,
            set_language,
            startup_files,
            instance_info,
            read_text_file,
            read_base64_file,
            write_text_file,
            write_binary_file,
            paths_exist,
            allow_media,
            store_media,
            ai_cache_get,
            ai_cache_put,
            ai_cache_list,
            ai_cache_delete,
            ai_http,
            sample_media_path,
            ffmpeg_info,
            ffmpeg_run,
            ffmpeg_stop,
            ffmpeg_feed,
            ffmpeg_probe,
            ffmpeg_devices,
            ffmpeg_download,
            ffmpeg_remove,
            scratch_path,
            scratch_remove,
            free_path,
            file_size,
            media_folder,
            scan_media,
            screens,
            input_state,
            shortcuts_hold,
            shortcuts_release,
            disc_drives,
            disc_join,
            disc_burn,
            disc_image,
            disc_erase,
            disc_read,
            folder_size,
            dvd_image,
            bd_image,
            office_to_pdf,
            list_voices,
            speak_to_file,
            import_background,
            remove_background,
            allow_background,
            open_document,
            open_doc_window,
            open_external,
            reveal_path,
            open_popup,
            popup_ready,
            window_drag,
            window_min_size,
            place_popup,
            hide_popup,
            close_popup,
            print_window,
            list_printers,
            print_direct,
            print_pages_to_pdf,
            open_render_window,
            take_render_job,
            close_render_window,
            share::share_start,
            share::share_stop,
            share::share_status,
            quit_app,
            raise_test_panic
        ])
        .run(tauri::generate_context!())
        .expect("error while running MyVideoEditor");
    drop(instance);
}

/// Cascades a later copy's window by 32 px for every other copy that runs, kept inside the work area
/// of its monitor (the window is still hidden; the page shows it).
fn offset_window(window: &WebviewWindow, copies: usize) {
    let (Ok(position), Ok(size)) = (window.outer_position(), window.outer_size()) else { return };
    let monitor = window.current_monitor().ok().flatten().or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else { return };
    let area = monitor.work_area();
    let step = (32.0 * monitor.scale_factor()).round() as i32;
    let (x, y) = instance::cascade(
        (position.x, position.y),
        (size.width, size.height),
        (area.position.x, area.position.y, area.size.width, area.size.height),
        step,
        copies,
    );
    let _ = window.set_position(PhysicalPosition::new(x, y));
}
