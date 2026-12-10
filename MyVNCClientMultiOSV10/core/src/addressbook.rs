//! The address book: saved servers with their options, a small picture of the last screen, and
//! connection files (.vnc) to hand a server's details to someone else.
//!
//! Saved passwords are scrambled with a key inside the program: that keeps them from being read at a
//! glance, not from someone who has the file and the program. The window says so.

use crate::options::Options;
use crate::util::{config_dir, now_ms, write_atomic};
use aes::Aes256;
use base64::Engine;
use eax::aead::{Aead, KeyInit};
use eax::Eax;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;

const SCRAMBLE_KEY: [u8; 32] = *b"MyVNCClient address book v1 key!";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub group: String,
    pub notes: String,
    pub favorite: bool,
    /// Where and how; `options.password` is always empty here (see `password`).
    pub options: Options,
    /// The scrambled password, or empty.
    pub password: String,
    /// What the window keeps per server: scaling, full screen, toolbar.
    pub view: Value,
    /// A small JPEG of the last screen (base64).
    pub thumbnail: String,
    pub created: u64,
    pub last_connected: u64,
    pub connections: u32,
}

pub fn scramble(password: &str) -> String {
    if password.is_empty() {
        return String::new();
    }
    let mut nonce = [0u8; 16];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut nonce);
    let cipher = Eax::<Aes256>::new_from_slice(&SCRAMBLE_KEY).expect("key");
    let sealed = cipher.encrypt(eax::aead::generic_array::GenericArray::from_slice(&nonce), password.as_bytes()).expect("encrypt");
    let mut all = nonce.to_vec();
    all.extend_from_slice(&sealed);
    base64::engine::general_purpose::STANDARD.encode(all)
}

pub fn unscramble(text: &str) -> String {
    let Ok(all) = base64::engine::general_purpose::STANDARD.decode(text) else { return String::new() };
    if all.len() < 32 {
        return String::new();
    }
    let cipher = Eax::<Aes256>::new_from_slice(&SCRAMBLE_KEY).expect("key");
    cipher.decrypt(eax::aead::generic_array::GenericArray::from_slice(&all[..16]), &all[16..]).ok().map(|p| String::from_utf8_lossy(&p).into_owned()).unwrap_or_default()
}

pub struct AddressBook {
    path: PathBuf,
    entries: Mutex<Vec<Entry>>,
}

fn new_id() -> String {
    let mut b = [0u8; 8];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut b);
    crate::util::hex(&b)
}

impl AddressBook {
    pub fn default_path() -> PathBuf {
        config_dir().join("address-book.json")
    }

    pub fn load(path: PathBuf) -> AddressBook {
        let entries = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        AddressBook { path, entries: Mutex::new(entries) }
    }

    fn store(&self, entries: &[Entry]) -> Result<(), String> {
        let data = serde_json::to_vec_pretty(entries).map_err(|e| e.to_string())?;
        write_atomic(&self.path, &data).map_err(|e| e.to_string())
    }

    pub fn list(&self) -> Vec<Entry> {
        self.entries.lock().unwrap().clone()
    }

    pub fn get(&self, id: &str) -> Option<Entry> {
        self.entries.lock().unwrap().iter().find(|e| e.id == id).cloned()
    }

    /// Adds or replaces (by id; a new id when empty). `password`: None keeps the saved one,
    /// Some("") forgets it, Some(text) saves it scrambled.
    pub fn save(&self, mut entry: Entry, password: Option<&str>) -> Result<Entry, String> {
        let mut list = self.entries.lock().unwrap();
        entry.options.password.clear();
        if entry.name.trim().is_empty() {
            entry.name = entry.options.host.clone();
        }
        let old = list.iter().position(|e| e.id == entry.id && !entry.id.is_empty());
        match password {
            Some(p) => entry.password = scramble(p),
            None => entry.password = old.map(|i| list[i].password.clone()).unwrap_or_default(),
        }
        match old {
            Some(i) => {
                let before = &list[i];
                entry.created = before.created;
                if entry.thumbnail.is_empty() {
                    entry.thumbnail = before.thumbnail.clone();
                }
                list[i] = entry.clone();
            }
            None => {
                entry.id = new_id();
                entry.created = now_ms();
                list.push(entry.clone());
            }
        }
        self.store(&list)?;
        Ok(entry)
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        let mut list = self.entries.lock().unwrap();
        list.retain(|e| e.id != id);
        self.store(&list)
    }

    /// The options for connecting, with the saved password filled in.
    pub fn options_for(&self, id: &str) -> Option<Options> {
        let e = self.get(id)?;
        let mut o = e.options.clone();
        o.password = unscramble(&e.password);
        Some(o)
    }

    /// After a connection: when, how often, and the last screen's picture.
    pub fn connected(&self, id: &str, thumbnail: Option<Vec<u8>>) {
        let mut list = self.entries.lock().unwrap();
        if let Some(e) = list.iter_mut().find(|e| e.id == id) {
            e.last_connected = now_ms();
            e.connections += 1;
            if let Some(t) = thumbnail {
                e.thumbnail = base64::engine::general_purpose::STANDARD.encode(t);
            }
            let _ = self.store(&list);
        }
    }

    pub fn set_thumbnail(&self, id: &str, jpeg: &[u8]) {
        let mut list = self.entries.lock().unwrap();
        if let Some(e) = list.iter_mut().find(|e| e.id == id) {
            e.thumbnail = base64::engine::general_purpose::STANDARD.encode(jpeg);
            let _ = self.store(&list);
        }
    }
}

// ───────────────────────── connection files

fn bool_text(b: bool) -> &'static str {
    if b {
        "1"
    } else {
        "0"
    }
}

/// A connection file: [Connection] host, port, the password as the classic files keep it
/// (8 characters, DES-scrambled hex), and [Options].
pub fn to_vnc_file(entry: &Entry, with_password: bool) -> String {
    let o = &entry.options;
    let mut s = String::from("[Connection]\r\n");
    s += &format!("Host={}\r\nPort={}\r\n", o.host, o.port);
    if !o.username.is_empty() {
        s += &format!("UserName={}\r\n", o.username);
    }
    if with_password {
        let p = unscramble(&entry.password);
        if !p.is_empty() {
            s += &format!("Password={}\r\n", crate::vncauth::obscure(&p));
        }
    }
    s += "[Options]\r\n";
    s += &format!("Name={}\r\n", entry.name);
    s += &format!("Shared={}\r\nViewOnly={}\r\n", bool_text(o.shared), bool_text(o.view_only));
    s += &format!("PreferredEncoding={}\r\n", o.encodings.first().map(String::as_str).unwrap_or("Tight"));
    s += &format!("JpegQualityLevel={}\r\nCompressLevel={}\r\nNoJpeg={}\r\n", o.quality, o.compress, bool_text(!o.jpeg));
    s += &format!("Encryption={}\r\nUseLocalCursor={}\r\nClipboard={}\r\n", o.encryption, bool_text(o.cursor_shape), bool_text(o.clipboard));
    let full = entry.view.get("fullScreen").and_then(Value::as_bool).unwrap_or(false);
    s += &format!("FullScreen={}\r\n", bool_text(full));
    s
}

/// Reads a connection file (keys in any case; host may carry ":display" or "::port").
pub fn from_vnc_file(text: &str) -> Option<(Entry, String)> {
    let mut e = Entry::default();
    let mut password = String::new();
    let mut host = String::new();
    let mut port: Option<u16> = None;
    let mut full = false;
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') || line.starts_with(';') || line.starts_with('#') {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else { continue };
        let v = v.trim();
        let on = v == "1" || v.eq_ignore_ascii_case("true") || v.eq_ignore_ascii_case("yes");
        match k.trim().to_ascii_lowercase().as_str() {
            "host" | "server" => host = v.to_string(),
            "port" => port = v.parse().ok(),
            "username" | "user" => e.options.username = v.to_string(),
            "password" => password = crate::vncauth::reveal(v),
            "name" => e.name = v.to_string(),
            "shared" => e.options.shared = on,
            "viewonly" => e.options.view_only = on,
            "preferredencoding" | "preferred_encoding" | "encoding" => {
                let want = v.to_string();
                if let Some(i) = e.options.encodings.iter().position(|n| n.eq_ignore_ascii_case(&want)) {
                    let n = e.options.encodings.remove(i);
                    e.options.encodings.insert(0, n);
                }
            }
            "jpegqualitylevel" | "quality" => e.options.quality = v.parse::<u8>().unwrap_or(8).min(9),
            "compresslevel" => e.options.compress = v.parse::<u8>().unwrap_or(6).min(9),
            "nojpeg" => e.options.jpeg = !on,
            "encryption" => e.options.encryption = v.to_string(),
            "uselocalcursor" => e.options.cursor_shape = on,
            "clipboard" => e.options.clipboard = on,
            "fullscreen" => full = on,
            _ => {}
        }
    }
    let (h, p) = crate::options::parse_address(&host, crate::options::DEFAULT_PORT)?;
    e.options.host = h;
    e.options.port = port.unwrap_or(p);
    e.view = serde_json::json!({ "fullScreen": full });
    if e.name.is_empty() {
        e.name = e.options.host.clone();
    }
    Some((e, password))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrambled_passwords() {
        let s = scramble("a long password, longer than 8");
        assert_ne!(s, scramble("a long password, longer than 8"));
        assert_eq!(unscramble(&s), "a long password, longer than 8");
        assert_eq!(unscramble("garbage"), "");
        assert_eq!(scramble(""), "");
    }

    #[test]
    fn save_and_connection_files() {
        let dir = tempfile::tempdir().unwrap();
        let book = AddressBook::load(dir.path().join("b.json"));
        let mut e = Entry { name: "Office".into(), ..Default::default() };
        e.options.host = "10.0.0.5".into();
        e.options.port = 5901;
        let saved = book.save(e, Some("secret12")).unwrap();
        assert!(!saved.id.is_empty());
        assert_eq!(book.options_for(&saved.id).unwrap().password, "secret12");
        // Saving again without a password keeps it.
        let again = book.save(Entry { name: "Office 2".into(), ..saved.clone() }, None).unwrap();
        assert_eq!(again.id, saved.id);
        let book = AddressBook::load(dir.path().join("b.json"));
        assert_eq!(book.list().len(), 1);
        assert_eq!(book.options_for(&saved.id).unwrap().password, "secret12");

        let file = to_vnc_file(&book.get(&saved.id).unwrap(), true);
        let (back, password) = from_vnc_file(&file).unwrap();
        assert_eq!(back.options.host, "10.0.0.5");
        assert_eq!(back.options.port, 5901);
        assert_eq!(password, "secret12");
        assert_eq!(back.name, "Office 2");

        let (other, _) = from_vnc_file("[connection]\nhost=example:2\nviewonly=1\npreferred_encoding=ZRLE\n").unwrap();
        assert_eq!(other.options.port, 5902);
        assert!(other.options.view_only);
        assert_eq!(other.options.encodings[0], "ZRLE");
        book.remove(&saved.id).unwrap();
        assert!(book.list().is_empty());
    }
}
