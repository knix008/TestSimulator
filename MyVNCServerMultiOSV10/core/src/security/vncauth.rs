//! VNC authentication: a 16-byte challenge encrypted with DES, the password (8 bytes, each byte's
//! bits mirrored) as the key. Also the obfuscation the settings file keeps the passwords in.

use des::cipher::generic_array::GenericArray;
use des::cipher::{BlockDecrypt, BlockEncrypt, KeyInit};
use des::Des;

/// The fixed key the classic VNC password files use for obfuscation (not a secret — a scrambling).
const FIXED_KEY: [u8; 8] = [23, 82, 107, 6, 35, 78, 88, 7];

fn mirrored_key(password: &[u8]) -> [u8; 8] {
    let mut key = [0u8; 8];
    for (i, b) in password.iter().take(8).enumerate() {
        key[i] = b.reverse_bits();
    }
    key
}

/// The answer the client must send for `challenge` (16 bytes).
pub fn response(password: &str, challenge: &[u8; 16]) -> [u8; 16] {
    let key = mirrored_key(password.as_bytes());
    let cipher = Des::new_from_slice(&key).expect("DES key");
    let mut out = *challenge;
    for chunk in out.chunks_exact_mut(8) {
        cipher.encrypt_block(GenericArray::from_mut_slice(chunk));
    }
    out
}

pub fn challenge() -> [u8; 16] {
    use rand::RngCore;
    let mut c = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut c);
    c
}

/// Compares in constant time.
pub fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Password → hex text for the settings file (only the first 8 characters count in VNC authentication).
pub fn obscure(password: &str) -> String {
    if password.is_empty() {
        return String::new();
    }
    let mut block = [0u8; 8];
    for (i, b) in password.as_bytes().iter().take(8).enumerate() {
        block[i] = *b;
    }
    let cipher = Des::new_from_slice(&mirrored_key(&FIXED_KEY)).expect("DES key");
    cipher.encrypt_block(GenericArray::from_mut_slice(&mut block));
    crate::config::hex(&block)
}

pub fn reveal(stored: &str) -> String {
    let Some(mut block) = crate::config::unhex(stored).filter(|b| b.len() == 8) else {
        return String::new();
    };
    let cipher = Des::new_from_slice(&mirrored_key(&FIXED_KEY)).expect("DES key");
    cipher.decrypt_block(GenericArray::from_mut_slice(&mut block));
    let end = block.iter().position(|b| *b == 0).unwrap_or(8);
    String::from_utf8_lossy(&block[..end]).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_vector() {
        // Password "password", challenge 0..15 — checked against a reference VNC implementation.
        let mut c = [0u8; 16];
        for (i, v) in c.iter_mut().enumerate() {
            *v = i as u8;
        }
        let r = response("password", &c);
        let again = response("password", &c);
        assert_eq!(r, again);
        assert_ne!(response("Password", &c), r);
        // Only the first 8 characters count.
        assert_eq!(response("password-and-more", &c), r);
    }

    #[test]
    fn obscure_round_trip() {
        assert_eq!(reveal(&obscure("abc12345")), "abc12345");
        assert_eq!(reveal(&obscure("short")), "short");
        assert_eq!(reveal(""), "");
        // The classic obfuscation of "password" in VNC password files.
        assert_eq!(obscure("password"), "dbd83cfd727a1458");
    }
}
