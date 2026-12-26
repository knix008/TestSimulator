//! Secrets: face photos and PINs are encrypted in the database with a key kept in a file of its own,
//! so a copy of the database alone shows neither. Whoever has both files can read them.
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use sha2::Digest;

pub use net::vault::Vault;
pub use net::{hex, random};
pub fn token() -> String {
    hex(&random::<32>())
}
pub fn sha256(s: &str) -> String {
    hex(&sha2::Sha256::digest(s.as_bytes()))
}
/// Compares without telling by its time where the difference is.
pub fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

pub fn hash_password(p: &str) -> String {
    let salt = SaltString::encode_b64(&random::<16>()).expect("salt");
    Argon2::default().hash_password(p.as_bytes(), &salt).expect("hash").to_string()
}
pub fn check_password(p: &str, hash: &str) -> bool {
    PasswordHash::new(hash).is_ok_and(|h| Argon2::default().verify_password(p.as_bytes(), &h).is_ok())
}
