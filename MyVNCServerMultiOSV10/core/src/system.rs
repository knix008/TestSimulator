//! Host facts the admin window shows (name, addresses, OS) and starting the program at login.

use serde::Serialize;
use std::path::PathBuf;

/// MYVNC_HOST_NAME, MYVNC_USER_NAME and MYVNC_ADDRESSES (comma-separated) stand in for the real
/// ones: the documents' pictures must not show the computer they were taken on.
pub fn host_name() -> String {
    for key in ["MYVNC_HOST_NAME", "COMPUTERNAME", "HOSTNAME"] {
        if let Ok(v) = std::env::var(key) {
            if !v.is_empty() {
                return v;
            }
        }
    }
    std::fs::read_to_string("/etc/hostname").map(|s| s.trim().to_string()).unwrap_or_default()
}

pub fn user_name() -> String {
    std::env::var("MYVNC_USER_NAME").or_else(|_| std::env::var("USERNAME")).or_else(|_| std::env::var("USER")).unwrap_or_default()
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
    if let Ok(list) = std::env::var("MYVNC_ADDRESSES") {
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

const ENTRY: &str = "MyVNCServer";

fn autostart_file() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        dirs::home_dir().map(|h| h.join("Library/LaunchAgents/com.shkwon.myvncserver.plist"))
    } else if cfg!(unix) {
        dirs::config_dir().map(|c| c.join("autostart/myvncserver.desktop"))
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
            format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict><key>Label</key><string>com.shkwon.myvncserver</string><key>ProgramArguments</key><array><string>{exe}</string><string>--minimized</string></array><key>RunAtLoad</key><true/></dict></plist>\n")
        } else {
            format!("[Desktop Entry]\nType=Application\nName={ENTRY}\nExec=\"{exe}\" --minimized\nX-GNOME-Autostart-enabled=true\n")
        };
        std::fs::write(path, text).map_err(|e| e.to_string())
    }
}
