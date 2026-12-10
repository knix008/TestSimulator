//! Servers met before: the fingerprint of each server's TLS certificate or RSA key, so a server that
//! suddenly shows another one (someone in between, or a reinstalled server) is noticed.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Known {
    /// "tls" or "rsa".
    pub kind: String,
    pub fingerprint: String,
    pub first_seen: u64,
    pub last_seen: u64,
}

/// What a check found.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum Check {
    Known,
    New,
    Changed { before: String },
}

pub struct KnownHosts {
    path: PathBuf,
    map: Mutex<BTreeMap<String, Known>>,
}

pub fn key(host: &str, port: u16, kind: &str) -> String {
    format!("{}:{port}#{kind}", host.to_lowercase())
}

impl KnownHosts {
    pub fn load(path: PathBuf) -> KnownHosts {
        let map = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        KnownHosts { path, map: Mutex::new(map) }
    }

    pub fn default_path() -> PathBuf {
        crate::util::config_dir().join("known-servers.json")
    }

    pub fn check(&self, host: &str, port: u16, kind: &str, fingerprint: &str) -> Check {
        match self.map.lock().unwrap().get(&key(host, port, kind)) {
            None => Check::New,
            Some(k) if k.fingerprint == fingerprint => Check::Known,
            Some(k) => Check::Changed { before: k.fingerprint.clone() },
        }
    }

    pub fn remember(&self, host: &str, port: u16, kind: &str, fingerprint: &str) {
        let now = crate::util::now_ms();
        let mut map = self.map.lock().unwrap();
        let entry = map.entry(key(host, port, kind)).or_insert_with(|| Known { kind: kind.into(), fingerprint: fingerprint.into(), first_seen: now, last_seen: now });
        if entry.fingerprint != fingerprint {
            entry.fingerprint = fingerprint.into();
            entry.first_seen = now;
        }
        entry.last_seen = now;
        let data = serde_json::to_vec_pretty(&*map).unwrap_or_default();
        drop(map);
        let _ = crate::util::write_atomic(&self.path, &data);
    }

    pub fn list(&self) -> Vec<(String, Known)> {
        self.map.lock().unwrap().iter().map(|(k, v)| (k.clone(), v.clone())).collect()
    }

    pub fn forget(&self, key: &str) {
        let mut map = self.map.lock().unwrap();
        map.remove(key);
        let data = serde_json::to_vec_pretty(&*map).unwrap_or_default();
        drop(map);
        let _ = crate::util::write_atomic(&self.path, &data);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_known_changed() {
        let dir = tempfile::tempdir().unwrap();
        let k = KnownHosts::load(dir.path().join("k.json"));
        assert_eq!(k.check("Host", 5900, "tls", "aa"), Check::New);
        k.remember("Host", 5900, "tls", "aa");
        let k = KnownHosts::load(dir.path().join("k.json"));
        assert_eq!(k.check("host", 5900, "tls", "aa"), Check::Known);
        assert_eq!(k.check("host", 5900, "tls", "bb"), Check::Changed { before: "aa".into() });
        assert_eq!(k.check("host", 5901, "tls", "aa"), Check::New);
        k.forget(&key("host", 5900, "tls"));
        assert_eq!(k.list().len(), 0);
    }
}
