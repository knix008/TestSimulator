//! Passwords and keys the app keeps for the user (cloud drives, AI servers): in the system's
//! credential store on Windows, otherwise — and whenever the app runs with its own settings folder
//! (MYOMNIDOCS_CONFIG_DIR, as the tests do) — encrypted in the app's settings folder with a key that
//! only this user can read.

use sha2::{Digest, Sha256};
use std::path::PathBuf;

#[cfg(windows)]
const PREFIX: &str = "MyOmniDocs/";

fn own_folder() -> Option<PathBuf> {
    std::env::var_os("MYOMNIDOCS_CONFIG_DIR").map(PathBuf::from)
}

pub fn set(name: &str, secret: &str) -> Result<(), String> {
    match own_folder() {
        Some(dir) => file::set(&dir, name, secret),
        None => system::set(name, secret),
    }
}

pub fn get(name: &str) -> Option<String> {
    match own_folder() {
        Some(dir) => file::get(&dir, name),
        None => system::get(name),
    }
}

pub fn remove(name: &str) {
    match own_folder() {
        Some(dir) => file::remove(&dir, name),
        None => system::remove(name),
    }
}

#[cfg(windows)]
mod system {
    use super::PREFIX;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Security::Credentials::{CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC};

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// The store keeps 2560 bytes an entry; a longer secret (a token) goes on in "name#1", "name#2"…
    const PART: usize = 2400;
    fn part(name: &str, i: usize) -> String {
        if i == 0 { name.to_string() } else { format!("{name}#{i}") }
    }

    pub fn set(name: &str, secret: &str) -> Result<(), String> {
        remove(name);
        let mut rest = secret;
        for i in 0.. {
            let mut end = rest.len().min(PART);
            while !rest.is_char_boundary(end) {
                end -= 1;
            }
            set_one(&part(name, i), &rest[..end])?;
            rest = &rest[end..];
            if rest.is_empty() {
                break;
            }
        }
        Ok(())
    }

    pub fn get(name: &str) -> Option<String> {
        let first = get_one(name)?;
        Some(std::iter::once(first).chain((1..).map_while(|i| get_one(&part(name, i)))).collect())
    }

    pub fn remove(name: &str) {
        for i in 0.. {
            if !remove_one(&part(name, i)) {
                break;
            }
        }
    }

    fn set_one(name: &str, secret: &str) -> Result<(), String> {
        let mut target = wide(&format!("{PREFIX}{name}"));
        let mut user = wide("MyOmniDocs");
        let mut blob = secret.as_bytes().to_vec();
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(target.as_mut_ptr()),
            UserName: PWSTR(user.as_mut_ptr()),
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        unsafe { CredWriteW(&credential, 0) }.map_err(|e| e.to_string())
    }

    fn get_one(name: &str) -> Option<String> {
        let target = wide(&format!("{PREFIX}{name}"));
        let mut found: *mut CREDENTIALW = std::ptr::null_mut();
        unsafe {
            CredReadW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None, &mut found).ok()?;
            let credential = &*found;
            let bytes = std::slice::from_raw_parts(credential.CredentialBlob, credential.CredentialBlobSize as usize).to_vec();
            CredFree(found as *const _);
            String::from_utf8(bytes).ok()
        }
    }

    fn remove_one(name: &str) -> bool {
        let target = wide(&format!("{PREFIX}{name}"));
        unsafe { CredDeleteW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None) }.is_ok()
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn a_long_secret_is_kept_in_parts() {
            let name = format!("test/long-{}", std::process::id());
            let long = "가b".repeat(2000);
            super::set(&name, &long).unwrap();
            assert_eq!(super::get(&name).as_deref(), Some(long.as_str()));
            super::set(&name, "short").unwrap();
            assert_eq!(super::get(&name).as_deref(), Some("short"));
            super::remove(&name);
            assert!(super::get(&name).is_none() && super::get_one(&super::part(&name, 1)).is_none());
        }
    }
}

#[cfg(not(windows))]
mod system {
    fn folder() -> Option<std::path::PathBuf> {
        let base = std::env::var_os("XDG_CONFIG_HOME").map(std::path::PathBuf::from).or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".config")))?;
        Some(base.join("com.shkwon.myomnidocs"))
    }
    pub fn set(name: &str, secret: &str) -> Result<(), String> {
        super::file::set(&folder().ok_or("no settings folder")?, name, secret)
    }
    pub fn get(name: &str) -> Option<String> {
        super::file::get(&folder()?, name)
    }
    pub fn remove(name: &str) {
        if let Some(dir) = folder() {
            super::file::remove(&dir, name)
        }
    }
}

/// `secrets.json` (name → nonce + encrypted bytes, hex) next to `secrets.key` (32 random bytes).
mod file {
    use super::*;
    use serde_json::{Map, Value};

    fn key(dir: &std::path::Path) -> Result<[u8; 32], String> {
        let path = dir.join("secrets.key");
        if let Ok(bytes) = std::fs::read(&path) {
            if let Ok(key) = <[u8; 32]>::try_from(bytes.as_slice()) {
                return Ok(key);
            }
        }
        let mut key = [0u8; 32];
        getrandom::getrandom(&mut key).map_err(|e| e.to_string())?;
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        std::fs::write(&path, key).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
        }
        Ok(key)
    }

    /// SHA-256 in counter mode as the key stream, and a SHA-256 tag over nonce and text.
    fn stream(key: &[u8; 32], nonce: &[u8], data: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(data.len());
        for (block, chunk) in data.chunks(32).enumerate() {
            let pad = Sha256::new().chain_update(key).chain_update(nonce).chain_update((block as u64).to_le_bytes()).finalize();
            out.extend(chunk.iter().zip(pad.iter()).map(|(a, b)| a ^ b));
        }
        out
    }

    fn tag(key: &[u8; 32], nonce: &[u8], sealed: &[u8]) -> Vec<u8> {
        Sha256::new().chain_update(b"tag").chain_update(key).chain_update(nonce).chain_update(sealed).finalize()[..16].to_vec()
    }

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    fn unhex(text: &str) -> Option<Vec<u8>> {
        (0..text.len()).step_by(2).map(|i| u8::from_str_radix(text.get(i..i + 2)?, 16).ok()).collect()
    }

    fn load(dir: &std::path::Path) -> Map<String, Value> {
        std::fs::read_to_string(dir.join("secrets.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    fn store(dir: &std::path::Path, map: &Map<String, Value>) -> Result<(), String> {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        std::fs::write(dir.join("secrets.json"), Value::Object(map.clone()).to_string()).map_err(|e| e.to_string())
    }

    pub fn set(dir: &std::path::Path, name: &str, secret: &str) -> Result<(), String> {
        let key = key(dir)?;
        let mut nonce = [0u8; 16];
        getrandom::getrandom(&mut nonce).map_err(|e| e.to_string())?;
        let sealed = stream(&key, &nonce, secret.as_bytes());
        let mut map = load(dir);
        map.insert(name.to_string(), Value::String(format!("{}.{}.{}", hex(&nonce), hex(&sealed), hex(&tag(&key, &nonce, &sealed)))));
        store(dir, &map)
    }

    pub fn get(dir: &std::path::Path, name: &str) -> Option<String> {
        let key = key(dir).ok()?;
        let map = load(dir);
        let mut parts = map.get(name)?.as_str()?.split('.');
        let (nonce, sealed, check) = (unhex(parts.next()?)?, unhex(parts.next()?)?, unhex(parts.next()?)?);
        if tag(&key, &nonce, &sealed) != check {
            return None;
        }
        String::from_utf8(stream(&key, &nonce, &sealed)).ok()
    }

    pub fn remove(dir: &std::path::Path, name: &str) {
        let mut map = load(dir);
        if map.remove(name).is_some() {
            let _ = store(dir, &map);
        }
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn secrets_are_kept_encrypted_and_come_back() {
            let dir = tempfile::tempdir().unwrap();
            super::set(dir.path(), "cloud/a", "pässword 1").unwrap();
            super::set(dir.path(), "ai/b", "key").unwrap();
            let raw = std::fs::read_to_string(dir.path().join("secrets.json")).unwrap();
            assert!(!raw.contains("password") && !raw.contains("pässword"));
            assert_eq!(super::get(dir.path(), "cloud/a").as_deref(), Some("pässword 1"));
            super::remove(dir.path(), "cloud/a");
            assert_eq!(super::get(dir.path(), "cloud/a"), None);
            assert_eq!(super::get(dir.path(), "ai/b").as_deref(), Some("key"));
        }
    }
}

/// Keeps a secret for the page (the page never reads it back: the host uses it for requests).
#[tauri::command]
pub fn secret_set(name: String, secret: String) -> Result<(), String> {
    if secret.is_empty() {
        remove(&name);
        Ok(())
    } else {
        set(&name, &secret)
    }
}

/// Whether a secret is kept (the settings show "saved" without showing it).
#[tauri::command]
pub fn secret_has(name: String) -> bool {
    get(&name).is_some()
}
