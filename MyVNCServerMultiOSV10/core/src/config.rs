//! Server settings, kept as JSON in the user's configuration folder (shared by the desktop app and
//! the headless server). Passwords: the VNC passwords are stored obfuscated (the server needs them to
//! check the DES challenge); user and admin passwords only as salted SHA-256 hashes.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const APP_DIR: &str = "MyVNCServer";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Permissions {
    pub view: bool,
    pub keyboard: bool,
    pub pointer: bool,
    pub clipboard: bool,
    pub file_transfer: bool,
    pub chat: bool,
    /// Accepted without asking the local user, even when "ask the local user" is on.
    pub skip_query: bool,
}

impl Default for Permissions {
    fn default() -> Self {
        Permissions { view: true, keyboard: true, pointer: true, clipboard: true, file_transfer: true, chat: true, skip_query: false }
    }
}

impl Permissions {
    pub fn view_only() -> Self {
        Permissions { view: true, keyboard: false, pointer: false, clipboard: false, file_transfer: false, chat: true, skip_query: false }
    }
    pub fn input(&self) -> bool {
        self.keyboard || self.pointer
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct User {
    pub name: String,
    pub salt: String,
    pub hash: String,
    pub permissions: Permissions,
    pub enabled: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct AccessRule {
    /// "192.168.0.10", "192.168.0.0/24", "10.0.0.1-10.0.0.99", "fe80::/10" or "*".
    pub pattern: String,
    /// "allow", "deny" or "query".
    pub action: String,
    pub enabled: bool,
    pub note: String,
}

impl Default for AccessRule {
    fn default() -> Self {
        AccessRule { pattern: "*".into(), action: "allow".into(), enabled: true, note: String::new() }
    }
}

/// An extra listening port that shows only part of the screen.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ExtraPort {
    pub port: u16,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub enabled: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Region {
    pub enabled: bool,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    // ── network
    pub port: u16,
    pub http_port: u16,
    pub http_enabled: bool,
    /// The browser viewer on the web port.
    pub web_viewer: bool,
    /// The admin console in a browser (/admin) — needs the admin password.
    pub web_admin: bool,
    /// The web port also answers HTTPS (TLS is told apart by its first byte).
    pub web_https: bool,
    pub loopback_only: bool,
    /// A viewer on this computer comes in without a password while no login is set up (no password,
    /// or no user accounts in user mode): the server can be tried out at once. Default on.
    pub local_no_password: bool,
    pub ipv6: bool,
    pub listen_address: String,
    pub extra_ports: Vec<ExtraPort>,
    pub start_listening: bool,

    // ── security
    /// "vnc" (password), "users" (user names and passwords), "none".
    pub auth: String,
    pub password: String,
    pub view_password: String,
    pub admin_salt: String,
    pub admin_hash: String,
    /// The admin password guards the settings in the desktop app too.
    pub protect_settings: bool,
    /// "always", "preferOn", "preferOff".
    pub encryption: String,
    pub sec_vencrypt: bool,
    pub sec_rsa_aes: bool,
    pub sec_tight: bool,
    pub sec_vnc: bool,
    pub users: Vec<User>,
    pub blacklist: bool,
    pub blacklist_threshold: u32,
    pub blacklist_seconds: u32,

    // ── access control
    pub access_rules: Vec<AccessRule>,
    pub default_action: String,

    // ── connections
    pub query_connect: bool,
    pub query_seconds: u32,
    /// "reject" or "accept" when nobody answers.
    pub query_default: String,
    pub query_view_only_button: bool,
    /// "client" (the viewer's flag), "always", "never".
    pub share_mode: String,
    /// Non-shared connection: "disconnectExisting" or "refuseNew".
    pub nonshared: String,
    pub max_clients: u32,
    pub idle_seconds: u32,
    /// After the last client leaves: "none", "lock", "logoff".
    pub disconnect_action: String,
    pub notify_connect: bool,
    pub repeater: String,

    // ── input and clipboard
    pub view_only: bool,
    pub allow_keyboard: bool,
    pub allow_pointer: bool,
    pub block_remote_on_local: bool,
    pub local_inactivity_seconds: u32,
    pub block_local_input: bool,
    pub clipboard_to_client: bool,
    pub clipboard_from_client: bool,
    pub raw_keyboard: bool,

    // ── display
    /// "all" or a display index ("0", "1", …).
    pub display: String,
    pub region: Region,
    pub poll_ms: u32,
    pub max_fps: u32,
    pub cursor_shape: bool,
    pub draw_cursor: bool,
    pub remove_wallpaper: bool,
    /// "auto" (the system's screen) or "test" (a moving test picture, for servers without a screen).
    pub capture: String,
    pub desktop_name: String,

    // ── encodings
    pub encodings: Vec<String>,
    pub jpeg: bool,
    pub default_quality: u8,
    pub default_compress: u8,

    // ── file transfer and chat
    pub file_transfer: bool,
    pub file_upload: bool,
    pub file_download: bool,
    pub file_root: String,
    pub chat: bool,

    // ── logging
    pub log_level: String,
    pub log_to_file: bool,
    pub log_file: String,

    // ── reverse connections
    pub reverse_recent: Vec<String>,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            port: 5900,
            http_port: 5800,
            http_enabled: true,
            web_viewer: true,
            web_admin: false,
            web_https: true,
            loopback_only: false,
            local_no_password: true,
            ipv6: true,
            listen_address: String::new(),
            extra_ports: Vec::new(),
            start_listening: true,
            auth: "vnc".into(),
            password: String::new(),
            view_password: String::new(),
            admin_salt: String::new(),
            admin_hash: String::new(),
            protect_settings: false,
            encryption: "preferOn".into(),
            sec_vencrypt: true,
            sec_rsa_aes: true,
            sec_tight: true,
            sec_vnc: true,
            users: Vec::new(),
            blacklist: true,
            blacklist_threshold: 5,
            blacklist_seconds: 60,
            access_rules: Vec::new(),
            default_action: "allow".into(),
            query_connect: false,
            query_seconds: 30,
            query_default: "reject".into(),
            query_view_only_button: true,
            share_mode: "client".into(),
            nonshared: "disconnectExisting".into(),
            max_clients: 0,
            idle_seconds: 0,
            disconnect_action: "none".into(),
            notify_connect: true,
            repeater: String::new(),
            view_only: false,
            allow_keyboard: true,
            allow_pointer: true,
            block_remote_on_local: false,
            local_inactivity_seconds: 3,
            block_local_input: false,
            clipboard_to_client: true,
            clipboard_from_client: true,
            raw_keyboard: true,
            display: "all".into(),
            region: Region::default(),
            poll_ms: 30,
            max_fps: 30,
            cursor_shape: true,
            draw_cursor: true,
            remove_wallpaper: false,
            capture: "auto".into(),
            desktop_name: String::new(),
            encodings: crate::proto::ENCODINGS.iter().map(|(_, n)| (*n).to_string()).collect(),
            jpeg: true,
            default_quality: 6,
            default_compress: 6,
            file_transfer: true,
            file_upload: true,
            file_download: true,
            file_root: String::new(),
            chat: true,
            log_level: "info".into(),
            log_to_file: false,
            log_file: String::new(),
            reverse_recent: Vec::new(),
        }
    }
}

pub fn config_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("MYVNC_CONFIG_DIR") {
        return PathBuf::from(dir);
    }
    dirs::config_dir().unwrap_or_else(std::env::temp_dir).join(APP_DIR)
}

pub fn default_path() -> PathBuf {
    config_dir().join("config.json")
}

impl Config {
    pub fn load(path: &Path) -> Config {
        std::fs::read_to_string(path).ok().and_then(|text| serde_json::from_str::<Config>(&text).ok()).map(|c| c.normalized()).unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(self).map_err(std::io::Error::other)?)?;
        std::fs::rename(&tmp, path)
    }

    /// Values out of range go back to sensible ones.
    pub fn normalized(mut self) -> Config {
        let d = Config::default();
        if self.port == 0 {
            self.port = d.port;
        }
        if self.http_port == 0 {
            self.http_port = d.http_port;
        }
        if !["vnc", "users", "none"].contains(&self.auth.as_str()) {
            self.auth = d.auth;
        }
        if !["always", "preferOn", "preferOff"].contains(&self.encryption.as_str()) {
            self.encryption = d.encryption;
        }
        if !["client", "always", "never"].contains(&self.share_mode.as_str()) {
            self.share_mode = d.share_mode;
        }
        if !["disconnectExisting", "refuseNew"].contains(&self.nonshared.as_str()) {
            self.nonshared = d.nonshared;
        }
        if !["none", "lock", "logoff"].contains(&self.disconnect_action.as_str()) {
            self.disconnect_action = d.disconnect_action;
        }
        if !["allow", "deny", "query"].contains(&self.default_action.as_str()) {
            self.default_action = d.default_action;
        }
        self.poll_ms = self.poll_ms.clamp(5, 2000);
        self.max_fps = self.max_fps.clamp(1, 120);
        self.default_quality = self.default_quality.min(9);
        self.default_compress = self.default_compress.min(9);
        self.query_seconds = self.query_seconds.clamp(5, 600);
        self.blacklist_threshold = self.blacklist_threshold.max(1);
        self
    }

    pub fn vnc_password(&self) -> String {
        crate::security::vncauth::reveal(&self.password)
    }
    pub fn view_only_password(&self) -> String {
        crate::security::vncauth::reveal(&self.view_password)
    }
    /// Whether a login is set up for the chosen method: the shared passwords, or user accounts.
    pub fn has_login(&self) -> bool {
        match self.auth.as_str() {
            "none" => false,
            "users" => !self.users.is_empty(),
            _ => !self.vnc_password().is_empty() || !self.view_only_password().is_empty(),
        }
    }
    pub fn has_admin_password(&self) -> bool {
        !self.admin_hash.is_empty()
    }
    pub fn check_admin(&self, password: &str) -> bool {
        self.has_admin_password() && hash_password(&self.admin_salt, password) == self.admin_hash
    }
    pub fn set_admin_password(&mut self, password: &str) {
        if password.is_empty() {
            self.admin_salt.clear();
            self.admin_hash.clear();
        } else {
            self.admin_salt = new_salt();
            self.admin_hash = hash_password(&self.admin_salt, password);
        }
    }
    pub fn encoding_enabled(&self, name: &str) -> bool {
        self.encodings.iter().any(|n| n.eq_ignore_ascii_case(name))
    }
    pub fn find_user(&self, name: &str) -> Option<&User> {
        self.users.iter().find(|u| u.enabled && u.name == name)
    }
    /// The user's permissions when `password` is right.
    pub fn check_user(&self, name: &str, password: &str) -> Option<Permissions> {
        let user = self.find_user(name)?;
        (hash_password(&user.salt, password) == user.hash).then(|| user.permissions.clone())
    }
}

pub fn new_salt() -> String {
    use rand::RngCore;
    let mut b = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut b);
    hex(&b)
}

pub fn hash_password(salt: &str, password: &str) -> String {
    use sha2::{Digest, Sha256};
    // Stretched a little so a copied settings file is slow to guess from.
    let mut h = Sha256::digest(format!("{salt}:{password}").as_bytes()).to_vec();
    for _ in 0..10_000 {
        let mut d = Sha256::new();
        d.update(&h);
        d.update(salt.as_bytes());
        h = d.finalize().to_vec();
    }
    hex(&h)
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn unhex(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 {
        return None;
    }
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_users() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.json");
        let mut c = Config::default();
        c.port = 5901;
        c.password = crate::security::vncauth::obscure("secret");
        c.set_admin_password("admin!");
        let salt = new_salt();
        c.users.push(User { name: "kim".into(), hash: hash_password(&salt, "pw"), salt, permissions: Permissions::view_only(), enabled: true });
        c.save(&path).unwrap();
        let back = Config::load(&path);
        assert_eq!(back, c);
        assert_eq!(back.vnc_password(), "secret");
        assert!(back.check_admin("admin!"));
        assert!(!back.check_admin("nope"));
        assert_eq!(back.check_user("kim", "pw"), Some(Permissions::view_only()));
        assert_eq!(back.check_user("kim", "x"), None);
    }

    #[test]
    fn bad_values_are_fixed() {
        let c = Config { auth: "weird".into(), poll_ms: 0, ..Config::default() }.normalized();
        assert_eq!(c.auth, "vnc");
        assert_eq!(c.poll_ms, 5);
    }
}
