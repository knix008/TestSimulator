//! Everything the app remembers, in one JSON file (`phone.json`) in the data folder.
//!
//! Every field is optional on purpose: a profile or contact may be completely empty, and a file written by
//! an older or newer version still loads (unknown fields are dropped, missing ones take defaults).

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};

pub const DEFAULT_PEER_PORT: u16 = 47554;
/// Call history kept on disk: the newest 100 calls (older ones drop off as new ones come in).
pub const MAX_HISTORY: usize = 100;
const MAX_MESSAGES: usize = 1000;
/// Largest stored photo (a data URL). The UI shrinks pictures to 256 px before saving.
const MAX_PHOTO: usize = 600 * 1024;
const MAX_TEXT: usize = 4000;
/// Ringtones the page can play (src/ringtone.js).
pub const RING_STYLES: [&str; 8] = ["chime", "classic", "digital", "marimba", "melody", "pulse", "soft", "bell"];

/// A person: me (the profile) or someone in the contact list. All fields optional.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Card {
    pub name: String,
    pub phone: String,
    pub email: String,
    pub department: String,
    pub position: String,
    pub memo: String,
    /// `data:image/...;base64,...` or empty.
    pub photo: String,
}

impl Card {
    /// Trims every field and drops what is too large or not a picture.
    pub fn clean(mut self) -> Self {
        for field in [&mut self.name, &mut self.phone, &mut self.email, &mut self.department, &mut self.position] {
            *field = clip(field.trim(), 200);
        }
        self.memo = clip(self.memo.trim(), MAX_TEXT);
        if !self.photo.starts_with("data:image/") || self.photo.len() > MAX_PHOTO {
            self.photo.clear();
        }
        self
    }

    pub fn is_empty(&self) -> bool {
        *self == Card::default()
    }
}

fn clip(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Contact {
    pub id: String,
    /// IP address (or host name) on the internal network.
    pub host: String,
    pub port: u16,
    #[serde(flatten)]
    pub card: Card,
    pub favorite: bool,
    pub created: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    /// TCP port this app listens on for calls and messages.
    pub peer_port: u16,
    /// Accept and place calls only with internal-network addresses.
    pub lan_only: bool,
    /// Do not disturb: incoming calls are answered "busy".
    pub dnd: bool,
    pub ringtone: bool,
    /// Ringtone style (see src/ringtone.js RING_STYLES).
    pub ring_style: String,
    /// Ringtone volume, 0–100.
    pub ring_volume: u32,
    /// Seconds an incoming call rings before it counts as missed.
    pub ring_seconds: u32,
    pub autostart: bool,
    /// "ko", "en", "ja" or "" (follow the system).
    pub language: String,
    /// "system", "light" or "dark".
    pub theme: String,
    pub camera: String,
    /// Camera resolution: 360p, 480p, 720p or 1080p.
    pub camera_resolution: String,
    /// Microphone sensitivity, 0–100; 50 leaves the microphone as it is, 100 doubles it.
    pub mic_level: u32,
    /// Older files kept the sensitivity as 0–200 %; read once, turned into `mic_level`, never written.
    #[serde(skip_serializing)]
    pub mic_gain: Option<u32>,
    pub microphone: String,
    pub speaker: String,
    /// Main window geometry (desktop), kept by the host.
    pub window: Option<serde_json::Value>,
    /// Sidebar width in pixels.
    pub sidebar: u32,
    /// The installer's language file already applied (its modification time), so it is applied once per install.
    pub install_stamp: u64,
    /// Record every call as soon as it connects (off by default; turned on in Settings).
    pub auto_record: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            peer_port: DEFAULT_PEER_PORT,
            lan_only: true,
            dnd: false,
            ringtone: true,
            ring_style: "chime".into(),
            ring_volume: 80,
            ring_seconds: 45,
            autostart: false,
            language: String::new(),
            theme: "system".into(),
            camera: String::new(),
            camera_resolution: "720p".into(),
            mic_level: 50,
            mic_gain: None,
            microphone: String::new(),
            speaker: String::new(),
            window: None,
            sidebar: 184,
            install_stamp: 0,
            auto_record: false,
        }
    }
}

impl Settings {
    pub fn clean(mut self) -> Self {
        if self.peer_port < 1024 {
            self.peer_port = DEFAULT_PEER_PORT;
        }
        self.ring_seconds = self.ring_seconds.clamp(10, 120);
        self.ring_volume = self.ring_volume.min(100);
        if let Some(old) = self.mic_gain.take() {
            self.mic_level = (old.min(200) + 1) / 2;
        }
        self.mic_level = self.mic_level.min(100);
        if !matches!(self.camera_resolution.as_str(), "360p" | "480p" | "720p" | "1080p") {
            self.camera_resolution = "720p".into();
        }
        if !RING_STYLES.contains(&self.ring_style.as_str()) {
            self.ring_style = "chime".into();
        }
        if !matches!(self.language.as_str(), "" | "ko" | "en" | "ja") {
            self.language.clear();
        }
        if !matches!(self.theme.as_str(), "system" | "light" | "dark") {
            self.theme = "system".into();
        }
        self.sidebar = self.sidebar.clamp(184, 276);
        self
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: String,
    /// "in" or "out".
    pub dir: String,
    pub host: String,
    pub port: u16,
    /// Name shown at the time (the contact's, else the caller's own profile name).
    pub name: String,
    pub video: bool,
    /// Start, milliseconds since 1970.
    pub at: u64,
    /// Talk time in seconds (0 when not answered).
    pub duration: u64,
    /// answered, missed, rejected, declined, busy, unreachable, noanswer, cancelled, failed
    pub result: String,
    /// The call's id (links its recording); empty for calls refused before they started.
    pub call: String,
}

/// A recorded call: `<data>/recordings/<id>.webm`, made by the page while the call was connected.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Recording {
    pub id: String,
    /// The call's id (its history entry has the same `call`).
    pub call: String,
    pub host: String,
    pub port: u16,
    pub name: String,
    pub video: bool,
    /// Start of the recording, milliseconds since 1970.
    pub at: u64,
    /// Length in seconds.
    pub duration: u64,
    /// File size in bytes.
    pub size: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct ChatEntry {
    pub id: String,
    /// "me", "peer" or "system".
    pub from: String,
    /// "text" or "call".
    pub kind: String,
    pub text: String,
    pub at: u64,
    /// For "me": whether the other side received it.
    pub ok: bool,
    /// For "call": the history entry.
    pub call: Option<HistoryEntry>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Data {
    pub profile: Card,
    pub contacts: Vec<Contact>,
    pub settings: Settings,
    pub history: Vec<HistoryEntry>,
    /// Recorded calls, newest first; each belongs to a call in `history`.
    pub recordings: Vec<Recording>,
    /// Chat threads by peer key ("host:port").
    pub messages: BTreeMap<String, Vec<ChatEntry>>,
    /// Unread count by peer key.
    pub unread: BTreeMap<String, u32>,
}

pub struct Store {
    path: PathBuf,
    pub data: Data,
}

impl Store {
    pub fn open(dir: &Path) -> io::Result<Store> {
        std::fs::create_dir_all(dir)?;
        let path = dir.join("phone.json");
        let data = match std::fs::read(&path) {
            Ok(bytes) => match serde_json::from_slice::<Data>(&bytes) {
                Ok(data) => data,
                Err(_) => {
                    // Keep the unreadable file for the user instead of overwriting it silently.
                    let _ = std::fs::rename(&path, dir.join("phone.json.bad"));
                    Data::default()
                }
            },
            Err(e) if e.kind() == io::ErrorKind::NotFound => Data::default(),
            Err(e) => return Err(e),
        };
        let mut store = Store { path, data };
        store.data.settings = store.data.settings.clone().clean();
        // A file from a version that kept more calls: keep the newest MAX_HISTORY.
        store.data.history.truncate(MAX_HISTORY);
        Ok(store)
    }

    /// Writes to a temporary file first, so a crash never leaves half a file.
    pub fn save(&self) -> io::Result<()> {
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(&self.data).map_err(io::Error::other)?)?;
        std::fs::rename(&tmp, &self.path)
    }

    pub fn save_contact(&mut self, mut contact: Contact) -> Contact {
        contact.card = contact.card.clean();
        contact.host = contact.host.trim().to_string();
        if contact.port == 0 {
            contact.port = DEFAULT_PEER_PORT;
        }
        if contact.id.is_empty() {
            contact.id = new_id();
        }
        if contact.created == 0 {
            contact.created = now_ms();
        }
        match self.data.contacts.iter_mut().find(|c| c.id == contact.id) {
            Some(slot) => *slot = contact.clone(),
            None => self.data.contacts.push(contact.clone()),
        }
        contact
    }

    pub fn delete_contact(&mut self, id: &str) -> bool {
        let before = self.data.contacts.len();
        self.data.contacts.retain(|c| c.id != id);
        before != self.data.contacts.len()
    }

    /// The contact for a peer: same address and port first, else the only contact at that address.
    pub fn find_contact(&self, host: &str, port: u16) -> Option<&Contact> {
        let host = crate::net::normalize_host(host);
        let same_host: Vec<&Contact> = self.data.contacts.iter().filter(|c| crate::net::normalize_host(&c.host) == host).collect();
        same_host.iter().find(|c| c.port == port).copied().or(if same_host.len() == 1 { Some(same_host[0]) } else { None })
    }

    /// The folder of phone.json (the app's data folder).
    pub fn dir(&self) -> PathBuf {
        self.path.parent().map(Path::to_path_buf).unwrap_or_default()
    }

    /// Where recorded calls are kept.
    pub fn recordings_dir(&self) -> PathBuf {
        self.dir().join("recordings")
    }

    /// Forgets recordings whose call is no longer in the history (deleted, cleared or past the newest
    /// MAX_HISTORY), except `keep` (a call still being recorded). Returns them, so their files can go too.
    pub fn drop_orphan_recordings(&mut self, keep: &[String]) -> Vec<Recording> {
        let calls: std::collections::HashSet<&str> = self.data.history.iter().map(|h| h.call.as_str()).filter(|c| !c.is_empty()).collect();
        let (kept, gone): (Vec<Recording>, Vec<Recording>) =
            std::mem::take(&mut self.data.recordings).into_iter().partition(|r| calls.contains(r.call.as_str()) || keep.contains(&r.call));
        self.data.recordings = kept;
        gone
    }

    pub fn push_history(&mut self, entry: HistoryEntry) {
        self.data.history.insert(0, entry);
        self.data.history.truncate(MAX_HISTORY);
    }

    pub fn push_message(&mut self, key: &str, entry: ChatEntry) {
        let thread = self.data.messages.entry(key.to_string()).or_default();
        thread.push(entry);
        if thread.len() > MAX_MESSAGES {
            let extra = thread.len() - MAX_MESSAGES;
            thread.drain(..extra);
        }
    }
}

pub fn clean_text(text: &str) -> String {
    clip(text.trim_end(), MAX_TEXT)
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_folder_gives_defaults_and_saves() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(dir.path()).unwrap();
        assert_eq!(store.data.settings.peer_port, DEFAULT_PEER_PORT);
        assert!(store.data.settings.lan_only);
        store.data.profile.name = "Kim".into();
        store.save().unwrap();
        let again = Store::open(dir.path()).unwrap();
        assert_eq!(again.data.profile.name, "Kim");
    }

    #[test]
    fn call_history_keeps_the_newest_100_and_survives_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(dir.path()).unwrap();
        for n in 0..130u64 {
            store.push_history(HistoryEntry { id: format!("h{n}"), at: n, ..Default::default() });
        }
        assert_eq!(store.data.history.len(), MAX_HISTORY);
        assert_eq!(store.data.history[0].id, "h129", "newest first");
        assert_eq!(store.data.history.last().unwrap().id, "h30", "the oldest 30 dropped");
        store.save().unwrap();
        let again = Store::open(dir.path()).unwrap();
        assert_eq!(again.data.history.len(), MAX_HISTORY);
        assert_eq!(again.data.history[0].id, "h129");
        // A file with more entries (an older version kept 500) is cut to the newest 100 on opening.
        let mut long = again.data.clone();
        long.history = (0..150u64).rev().map(|n| HistoryEntry { id: format!("old{n}"), at: n, ..Default::default() }).collect();
        std::fs::write(dir.path().join("phone.json"), serde_json::to_vec(&long).unwrap()).unwrap();
        let cut = Store::open(dir.path()).unwrap();
        assert_eq!(cut.data.history.len(), MAX_HISTORY);
        assert_eq!(cut.data.history[0].id, "old149");
    }

    #[test]
    fn unreadable_file_is_kept_aside() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("phone.json"), b"{not json").unwrap();
        let store = Store::open(dir.path()).unwrap();
        assert!(store.data.contacts.is_empty());
        assert!(dir.path().join("phone.json.bad").exists());
    }

    #[test]
    fn contacts_need_no_fields() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(dir.path()).unwrap();
        let saved = store.save_contact(Contact::default());
        assert!(!saved.id.is_empty());
        assert_eq!(saved.port, DEFAULT_PEER_PORT);
        assert!(saved.card.is_empty());
        let mut edit = saved.clone();
        edit.card.name = "  Lee  ".into();
        edit.card.photo = "javascript:alert(1)".into();
        let edited = store.save_contact(edit);
        assert_eq!(edited.card.name, "Lee");
        assert!(edited.card.photo.is_empty());
        assert_eq!(store.data.contacts.len(), 1);
        assert!(store.delete_contact(&saved.id));
        assert!(store.data.contacts.is_empty());
    }

    #[test]
    fn contact_lookup_prefers_the_port() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(dir.path()).unwrap();
        let a = store.save_contact(Contact { host: "192.168.0.7".into(), port: 47554, ..Default::default() });
        assert_eq!(store.find_contact("192.168.0.7", 50000).map(|c| c.id.clone()), Some(a.id.clone()));
        let b = store.save_contact(Contact { host: "192.168.0.7".into(), port: 47555, ..Default::default() });
        assert_eq!(store.find_contact("192.168.0.7", 47555).map(|c| c.id.clone()), Some(b.id));
        assert_eq!(store.find_contact("192.168.0.7", 47554).map(|c| c.id.clone()), Some(a.id));
        assert!(store.find_contact("192.168.0.7", 1).is_none());
        assert!(store.find_contact("192.168.0.8", 47554).is_none());
    }

    #[test]
    fn old_microphone_sensitivity_becomes_the_0_to_100_scale() {
        for (old, level) in [(0, 0), (100, 50), (150, 75), (200, 100), (900, 100)] {
            let s: Settings = serde_json::from_value(serde_json::json!({ "micGain": old })).unwrap();
            assert_eq!(s.clean().mic_level, level, "{old} %");
        }
        let fresh = Settings::default().clean();
        assert_eq!(fresh.mic_level, 50);
        let written = serde_json::to_value(&fresh).unwrap();
        assert_eq!(written["micLevel"], 50);
        assert!(written.get("micGain").is_none(), "the old key is not written again");
    }

    #[test]
    fn settings_are_kept_in_range() {
        let s = Settings { peer_port: 80, ring_seconds: 5, language: "xx".into(), theme: "neon".into(), sidebar: 5, ring_volume: 300, ring_style: "siren".into(), mic_level: 900, camera_resolution: "8k".into(), ..Default::default() }.clean();
        assert_eq!(s.ring_volume, 100);
        assert_eq!(s.ring_style, "chime");
        assert_eq!(s.mic_level, 100);
        assert_eq!(s.camera_resolution, "720p");
        assert_eq!(s.peer_port, DEFAULT_PEER_PORT);
        assert_eq!(s.ring_seconds, 10);
        assert_eq!(s.language, "");
        assert_eq!(s.theme, "system");
        assert_eq!(s.sidebar, 184);
    }
}
