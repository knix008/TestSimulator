//! Host facts the admin window shows (name, addresses, OS) and starting the program at login.

use serde::Serialize;
use std::path::PathBuf;

/// MYX_HOST_NAME, MYX_USER_NAME and MYX_ADDRESSES (comma-separated) stand in for the real
/// ones: the documents' pictures must not show the computer they were taken on.
pub fn host_name() -> String {
    for key in ["MYX_HOST_NAME", "COMPUTERNAME", "HOSTNAME"] {
        if let Ok(v) = std::env::var(key) {
            if !v.is_empty() {
                return v;
            }
        }
    }
    std::fs::read_to_string("/etc/hostname").map(|s| s.trim().to_string()).unwrap_or_default()
}

pub fn user_name() -> String {
    std::env::var("MYX_USER_NAME").or_else(|_| std::env::var("USERNAME")).or_else(|_| std::env::var("USER")).unwrap_or_default()
}

pub fn os_name() -> &'static str {
    if cfg!(windows) {
        "Windows"
    } else if cfg!(target_os = "macos") {
        "macOS"
    } else if cfg!(target_os = "linux") {
        "Linux"
    } else {
        "Unix"
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Address {
    pub interface: String,
    pub ip: String,
    pub ipv6: bool,
    pub loopback: bool,
}

pub fn addresses() -> Vec<Address> {
    if let Ok(list) = std::env::var("MYX_ADDRESSES") {
        let mut out: Vec<Address> = list.split(',').filter(|s| !s.is_empty()).map(|ip| Address { interface: "lan".into(), ip: ip.trim().into(), ipv6: ip.contains(':'), loopback: false }).collect();
        out.push(Address { interface: "loopback".into(), ip: "127.0.0.1".into(), ipv6: false, loopback: true });
        return out;
    }
    let mut list: Vec<Address> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .map(|i| Address { interface: i.name.clone(), ip: i.ip().to_string(), ipv6: i.ip().is_ipv6(), loopback: i.is_loopback() })
        .collect();
    list.sort_by_key(|a| (a.loopback, a.ipv6, a.ip.clone()));
    list
}

// ───────────────────────── start at login

const ENTRY: &str = "MyXWindows";

fn autostart_file() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        dirs::home_dir().map(|h| h.join("Library/LaunchAgents/com.shkwon.myxwindows.plist"))
    } else if cfg!(unix) {
        dirs::config_dir().map(|c| c.join("autostart/myxwindows.desktop"))
    } else {
        None
    }
}

#[cfg(windows)]
fn run_key() -> Option<windows::Win32::System::Registry::HKEY> {
    use windows::core::w;
    use windows::Win32::System::Registry::*;
    let mut key = HKEY::default();
    unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run"), Some(0), KEY_READ | KEY_WRITE, &mut key).ok().ok()? };
    Some(key)
}

pub fn autostart_enabled() -> bool {
    #[cfg(windows)]
    {
        use windows::core::HSTRING;
        use windows::Win32::System::Registry::*;
        let Some(key) = run_key() else { return false };
        let name = HSTRING::from(ENTRY);
        let found = unsafe { RegQueryValueExW(key, &name, None, None, None, None).is_ok() };
        unsafe {
            let _ = RegCloseKey(key);
        }
        found
    }
    #[cfg(not(windows))]
    {
        autostart_file().map(|p| p.exists()).unwrap_or(false)
    }
}

/// Starts `exe` (with `--minimized`) when the user logs in, or stops doing so.
pub fn set_autostart(on: bool, exe: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::core::HSTRING;
        use windows::Win32::System::Registry::*;
        let _ = autostart_file();
        let key = run_key().ok_or("cannot open the Run key")?;
        let name = HSTRING::from(ENTRY);
        let result = unsafe {
            if on {
                let value: Vec<u16> = format!("\"{exe}\" --minimized").encode_utf16().chain(std::iter::once(0)).collect();
                let bytes = std::slice::from_raw_parts(value.as_ptr() as *const u8, value.len() * 2);
                RegSetValueExW(key, &name, Some(0), REG_SZ, Some(bytes)).ok().map_err(|e| e.to_string())
            } else {
                let _ = RegDeleteValueW(key, &name);
                Ok(())
            }
        };
        unsafe {
            let _ = RegCloseKey(key);
        }
        result
    }
    #[cfg(not(windows))]
    {
        let path = autostart_file().ok_or("no autostart folder")?;
        if !on {
            let _ = std::fs::remove_file(&path);
            return Ok(());
        }
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let text = if cfg!(target_os = "macos") {
            format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict><key>Label</key><string>com.shkwon.myxwindows</string><key>ProgramArguments</key><array><string>{exe}</string><string>--minimized</string></array><key>RunAtLoad</key><true/></dict></plist>\n")
        } else {
            format!("[Desktop Entry]\nType=Application\nName={ENTRY}\nExec=\"{exe}\" --minimized\nX-GNOME-Autostart-enabled=true\n")
        };
        std::fs::write(path, text).map_err(|e| e.to_string())
    }
}

/// The settings folder. MYX_CONFIG_DIR puts it elsewhere (the tests, the documents' pictures).
pub fn config_dir() -> PathBuf {
    std::env::var_os("MYX_CONFIG_DIR").map(PathBuf::from).unwrap_or_else(|| dirs::config_dir().unwrap_or_default().join("MyXWindows"))
}

/// A run with its own settings folder stands alone: it must never reach the user's app.
pub fn standalone() -> bool {
    std::env::var_os("MYX_CONFIG_DIR").is_some()
}

/// The tests' runs: windows stay off the screen and never take the keyboard.
pub fn quiet() -> bool {
    std::env::var_os("MYX_QUIET").is_some()
}

/// `MYX_QUIET=1` also keeps the X programs' windows off the screen (`MYX_QUIET=app` shows those).
pub fn no_windows() -> bool {
    std::env::var("MYX_QUIET").is_ok_and(|v| v == "1")
}

/// The clipboard of this computer for windows that are web views (xwin.rs). On Windows myx-native has it.
pub struct Clipboard {
    #[cfg(not(windows))]
    board: Option<arboard::Clipboard>,
    /// What both sides have: the same thing does not go back and forth.
    #[cfg(not(windows))]
    last: String,
}

impl Clipboard {
    pub fn new() -> Clipboard {
        #[cfg(windows)]
        return Clipboard {};
        #[cfg(not(windows))]
        {
            Clipboard { board: if quiet() { None } else { arboard::Clipboard::new().ok() }, last: String::new() }
        }
    }

    pub fn put(&mut self, c: &myx_core::host::Clip) {
        #[cfg(windows)]
        let _ = c;
        #[cfg(not(windows))]
        if let Some(b) = &mut self.board {
            if let Some(t) = &c.text {
                self.last = t.clone();
                let _ = b.set_text(t.clone());
            } else if let Some((w, h, rgba)) = c.png.as_deref().and_then(myx_web::unpng) {
                let _ = b.set_image(arboard::ImageData { width: w as usize, height: h as usize, bytes: rgba.into() });
            }
        }
    }

    /// Text copied since the last look.
    pub fn news(&mut self) -> Option<myx_core::host::Clip> {
        #[cfg(windows)]
        return None;
        #[cfg(not(windows))]
        {
            let t = self.board.as_mut()?.get_text().ok()?;
            if t.is_empty() || t == self.last {
                return None;
            }
            self.last = t.clone();
            Some(myx_core::host::Clip { text: Some(t), png: None })
        }
    }
}
