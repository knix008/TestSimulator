//! Passwords and tokens: encrypted in the database with a key that the operating system's own
//! vault keeps (Windows Credential Manager, macOS Keychain, Secret Service). Where there is no
//! vault — the web server on a bare machine — the key is a file only the owner may read.
use crate::error::{Error, Result};
use crate::store::Store;
use crate::util::random_bytes;
use aes_gcm::aead::{Aead, Payload};
use aes_gcm::{Aes256Gcm, Key, KeyInit, Nonce};
use base64::Engine;
use rusqlite::OptionalExtension;
use std::path::Path;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

pub struct Vault {
    cipher: Aes256Gcm,
    pub in_system: bool,
}

fn key_file(path: &Path) -> Result<[u8; 32]> {
    if let Ok(text) = std::fs::read_to_string(path) {
        return B64.decode(text.trim()).ok().and_then(|b| b.try_into().ok()).ok_or_else(|| Error::new("vault", "the key file is damaged"));
    }
    let key = random_bytes::<32>();
    let mut open = std::fs::OpenOptions::new();
    open.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        open.mode(0o600);
    }
    use std::io::Write;
    open.open(path)?.write_all(B64.encode(key).as_bytes())?;
    Ok(key)
}

impl Vault {
    pub fn open(dir: &Path, system: bool) -> Result<Vault> {
        let file = dir.join("vault.key");
        let mut in_system = false;
        let key = if system && !file.exists() {
            let entry = keyring::Entry::new("MyMailBox", "vault-key");
            match entry.as_ref().map(|e| e.get_password()) {
                Ok(Ok(text)) => {
                    in_system = true;
                    B64.decode(text.trim()).ok().and_then(|b| b.try_into().ok()).ok_or_else(|| Error::new("vault", "damaged"))?
                }
                Ok(Err(keyring::Error::NoEntry)) => {
                    let key = random_bytes::<32>();
                    in_system = entry.as_ref().is_ok_and(|e| e.set_password(&B64.encode(key)).is_ok() && e.get_password().is_ok());
                    if in_system { key } else { key_file(&file)? }
                }
                _ => key_file(&file)?,
            }
        } else {
            key_file(&file)?
        };
        Ok(Vault { cipher: Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key)), in_system })
    }

    pub fn set(&self, store: &Store, name: &str, secret: &str) -> Result<()> {
        if secret.is_empty() {
            store.db.execute("DELETE FROM secrets WHERE key=?1", [name])?;
            return Ok(());
        }
        let nonce = random_bytes::<12>();
        // The name is part of what is sealed: one account's secret cannot be swapped for another's.
        let sealed = self.cipher.encrypt(Nonce::from_slice(&nonce), Payload { msg: secret.as_bytes(), aad: name.as_bytes() }).map_err(|_| Error::new("vault", "encrypt"))?;
        let mut blob = nonce.to_vec();
        blob.extend(sealed);
        store.db.execute("INSERT OR REPLACE INTO secrets(key, value) VALUES(?1, ?2)", rusqlite::params![name, blob])?;
        Ok(())
    }

    pub fn get(&self, store: &Store, name: &str) -> Result<Option<String>> {
        let blob: Option<Vec<u8>> = store.db.query_row("SELECT value FROM secrets WHERE key=?1", [name], |r| r.get(0)).optional()?;
        let Some(blob) = blob.filter(|b| b.len() > 12) else { return Ok(None) };
        let plain = self.cipher.decrypt(Nonce::from_slice(&blob[..12]), Payload { msg: &blob[12..], aad: name.as_bytes() }).map_err(|_| Error::new("vault", "the saved password cannot be opened with this computer's key"))?;
        Ok(String::from_utf8(plain).ok())
    }
}
