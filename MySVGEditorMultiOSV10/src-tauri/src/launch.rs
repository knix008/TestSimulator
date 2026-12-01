//! How the web views start: the WebView2 browser arguments every window of the program shares,
//! chosen to keep memory low, and the launch options behind them (kept in launch.json next to the
//! window state, read before the first window exists).
//!
//! Measured (Windows 11, the start page and an open sample, private memory of the whole process
//! tree): WebView2 defaults ~430 MB in 8 processes; one shared renderer ~380 MB; the GPU work inside
//! the browser process instead of a GPU process of its own (still hardware rendering) and the network
//! service there too ~225 MB in 5 processes; no GPU at all (software rendering) ~205 MB.
//! Every web view on one profile must get the very same arguments, or the later windows are never
//! created — so all of them come from `browser_args()`.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::OnceLock;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct LaunchOptions {
    /// GPU rendering when this computer has a hardware GPU (inside the browser process: no GPU
    /// process of its own). Off, or no hardware GPU: software rendering (Chromium would otherwise
    /// emulate a GPU in software, which costs more memory and time than drawing in software).
    pub hardware_acceleration: bool,
}

impl Default for LaunchOptions {
    fn default() -> Self {
        Self { hardware_acceleration: true }
    }
}

static ARGS: OnceLock<String> = OnceLock::new();
static FILE: OnceLock<Option<PathBuf>> = OnceLock::new();

/// Where launch.json lives (MYSVGEDITOR_CONFIG_DIR, else the program's config folder).
fn file(app: &tauri::AppHandle) -> Option<PathBuf> {
    FILE.get_or_init(|| {
        use tauri::Manager;
        let dir = match std::env::var_os("MYSVGEDITOR_CONFIG_DIR") {
            Some(dir) => PathBuf::from(dir),
            None => app.path().app_config_dir().ok()?,
        };
        Some(dir.join("launch.json"))
    })
    .clone()
}

pub fn load(app: &tauri::AppHandle) -> LaunchOptions {
    file(app)
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

pub fn save(app: &tauri::AppHandle, options: LaunchOptions) -> Result<(), String> {
    let path = file(app).ok_or("no config folder")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    }
    std::fs::write(&path, serde_json::to_string_pretty(&options).map_err(|error| error.to_string())?).map_err(|error| error.to_string())
}

static GPU: OnceLock<bool> = OnceLock::new();

/// Does this computer have a hardware GPU? (Windows: a DXGI adapter that is not a software one, not
/// the Microsoft Basic Render Driver, and has video memory of its own; other systems: assumed yes.)
pub fn has_hardware_gpu() -> bool {
    *GPU.get_or_init(detect_gpu)
}

#[cfg(windows)]
fn detect_gpu() -> bool {
    use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE};
    let Ok(factory) = (unsafe { CreateDXGIFactory1::<IDXGIFactory1>() }) else { return true };
    let mut i = 0;
    while let Ok(adapter) = unsafe { factory.EnumAdapters1(i) } {
        i += 1;
        let Ok(desc) = (unsafe { adapter.GetDesc1() }) else { continue };
        let software = desc.Flags & (DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0;
        // Microsoft Basic Render Driver (WARP): vendor 0x1414.
        if !software && desc.VendorId != 0x1414 && desc.DedicatedVideoMemory > 0 {
            return true;
        }
    }
    false
}

#[cfg(not(windows))]
fn detect_gpu() -> bool {
    true
}

/// The browser arguments for these options on a computer with (`gpu`) or without a hardware GPU.
pub fn args_for(options: LaunchOptions, gpu: bool) -> String {
    let mut args = vec![
        // Tauri's own defaults (replaced when arguments are given, so repeated here).
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,AutofillServerCommunication,Translate,OptimizationHints,MediaRouter".to_string(),
        // All windows (editor, dialogs, menus, guide) in one renderer process.
        "--process-per-site".to_string(),
        "--renderer-process-limit=1".to_string(),
        // The network service inside the browser process (one process fewer).
        "--enable-features=NetworkServiceInProcess2,NetworkServiceInProcess".to_string(),
        // Nothing fetched in the background (the program loads only its own pages).
        "--disable-background-networking".to_string(),
        "--disable-component-update".to_string(),
    ];
    // The GPU process alone took ~200 MB; inside the browser process it costs a fraction of that.
    args.push(if options.hardware_acceleration && gpu { "--in-process-gpu" } else { "--disable-gpu" }.to_string());
    args.join(" ")
}

/// The arguments for this run: decided once, at the first window.
pub fn browser_args(app: &tauri::AppHandle) -> &'static str {
    ARGS.get_or_init(|| args_for(load(app), has_hardware_gpu()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gpu_in_process_by_default_and_software_when_off() {
        let args = args_for(LaunchOptions::default(), true);
        assert!(args.contains("--in-process-gpu") && !args.contains("--disable-gpu"));
        assert!(args.contains("--renderer-process-limit=1"));
        assert!(args_for(LaunchOptions { hardware_acceleration: false }, true).contains("--disable-gpu"));
        // No hardware GPU: software rendering even with the option on.
        let none = args_for(LaunchOptions::default(), false);
        assert!(none.contains("--disable-gpu") && !none.contains("--in-process-gpu"));
    }

    #[test]
    fn this_computer_is_asked_about_its_gpu() {
        // Whatever the answer, asking twice gives the same one (it is decided once per run).
        assert_eq!(has_hardware_gpu(), has_hardware_gpu());
    }

    #[test]
    fn options_read_with_missing_fields() {
        let options: LaunchOptions = serde_json::from_str("{}").unwrap();
        assert_eq!(options, LaunchOptions::default());
        let options: LaunchOptions = serde_json::from_str(r#"{"hardwareAcceleration":true}"#).unwrap();
        assert!(options.hardware_acceleration);
    }
}
