//! What the user chose, kept in camera.json. At first: the first webcam, for this computer only,
//! with the user name admin and the password admin.
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct Settings {
    /// "": the first webcam; the name of a webcam; or "test".
    pub source: String,
    /// "": the webcam's name.
    pub name: String,
    pub user: String,
    pub password: String,
    /// Other computers may connect.
    pub network: bool,
    pub width: u32,
    /// "camera": an IP camera for other programs; "face": a face terminal at a door.
    pub mode: String,
    /// The face terminal's own number; made when it is first needed.
    pub sn: String,
    /// Works with a server at this address; without `join` by itself.
    pub join: bool,
    pub server: String,
    /// Asks for more likeness: refuses the right person sooner, a wrong one more surely.
    pub strict: bool,
    /// The server's own certificate (PEM), where its address begins with https and no authority vouches for it.
    pub certificate: String,
    /// Asks for a turn of the head before it opens: a photo cannot do that.
    pub liveness: bool,
    /// The log of the face terminal also as files, every so many minutes; how large, and how many stay.
    pub log_files: bool,
    pub log_minutes: u32,
    pub log_megabytes: u32,
    pub log_keep: u32,
}
pub const FACE: &str = "face";
impl Default for Settings {
    fn default() -> Settings { Settings { source: String::new(), name: String::new(), user: "admin".into(), password: "admin".into(), network: false, width: 640, mode: "camera".into(), sn: String::new(), join: false, server: "http://127.0.0.1:8718".into(), strict: false, certificate: String::new(), liveness: false, log_files: false, log_minutes: 60, log_megabytes: 5, log_keep: 60 } }
}

impl Settings {
    pub fn load(folder: &Path) -> Settings { std::fs::read(folder.join("camera.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() }
    pub fn save(&self, folder: &Path) -> Result<(), String> {
        let file = folder.join("camera.json");
        std::fs::create_dir_all(folder).and_then(|_| std::fs::write(&file, serde_json::to_vec_pretty(self).unwrap_or_default())).map_err(|e| format!("{}: {e}", file.display()))?;
        // The password is in it: for this user's eyes only.
        #[cfg(unix)]
        { use std::os::unix::fs::PermissionsExt; let _ = std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600)); }
        Ok(())
    }
    /// A code of what is wrong, or nothing.
    pub fn wrong(&self) -> Option<&'static str> {
        let plain = |t: &str| !t.is_empty() && t.len() <= 64 && t.bytes().all(|b| b.is_ascii_graphic() && !matches!(b, b'"' | b'\\' | b',' | b':'));
        if !plain(&self.user) { return Some("camera-user") }
        if !plain(&self.password) { return Some("camera-password") }
        let at = self.server.strip_prefix("http://").or_else(|| self.server.strip_prefix("https://")).unwrap_or("");
        if at.is_empty() || self.server.len() > 200 || !at.bytes().all(|b| b.is_ascii_alphanumeric() || b".-:[]_".contains(&b)) { return Some("bad-address") }
        if !self.certificate.is_empty() && !self.certificate.contains("-----BEGIN CERTIFICATE-----") { return Some("bad-certificate") }
        if !(1..=43_200).contains(&self.log_minutes) || !(1..=1024).contains(&self.log_megabytes) || self.log_keep > 100_000 { return Some("log-files") }
        None
    }
    pub fn size(&self) -> (u32, u32) { match self.width { 1280 => (1280, 720), 1920 => (1920, 1080), _ => super::source::SIZE } }
    pub fn host(&self) -> &'static str { if self.network { "0.0.0.0" } else { "127.0.0.1" } }
    /// As other programs see it.
    pub fn shown_name(&self) -> String {
        if !self.name.is_empty() { return self.name.clone() }
        match self.source.as_str() {
            super::source::TEST => "Test camera".into(),
            "" => super::source::webcams().into_iter().next().map_or("Webcam".into(), |c| c.1),
            n => n.into(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn settings_are_kept_and_checked() {
        let d = tempfile::tempdir().unwrap();
        let mut s = Settings::load(d.path());
        assert_eq!((s.source.as_str(), s.user.as_str(), s.password.as_str(), s.network), ("", "admin", "admin", false));
        s.user = "door".into();
        s.password = "Better-1".into();
        s.save(d.path()).unwrap();
        assert_eq!(Settings::load(d.path()), s);
        s.server = "ftp://x".into();
        assert_eq!(s.wrong(), Some("bad-address"));
        s.server = "http://192.168.0.10:8718".into();
        assert_eq!(s.wrong(), None);
        for bad in ["", "a b", "a\"b", "비밀"] { s.password = bad.into(); assert_eq!(s.wrong(), Some("camera-password"), "{bad}") }
    }
}
