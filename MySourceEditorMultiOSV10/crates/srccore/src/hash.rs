//! Checksums of text or bytes (UltraEdit "MD5/SHA"): CRC-32, MD5, SHA-1, SHA-256, SHA-512.
use md5::Digest;
use serde_json::{json, Value};

pub const ALGORITHMS: &[&str] = &["crc32", "md5", "sha1", "sha256", "sha512"];

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn hash(bytes: &[u8], which: &[String]) -> Value {
    let want = |a: &str| which.is_empty() || which.iter().any(|w| w == a);
    let mut out = serde_json::Map::new();
    if want("crc32") {
        out.insert("crc32".into(), json!(format!("{:08x}", crc32fast::hash(bytes))));
    }
    if want("md5") {
        out.insert("md5".into(), json!(hex(&md5::Md5::digest(bytes))));
    }
    if want("sha1") {
        out.insert("sha1".into(), json!(hex(&sha1::Sha1::digest(bytes))));
    }
    if want("sha256") {
        out.insert("sha256".into(), json!(hex(&sha2::Sha256::digest(bytes))));
    }
    if want("sha512") {
        out.insert("sha512".into(), json!(hex(&sha2::Sha512::digest(bytes))));
    }
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    #[test]
    fn known_values() {
        let v = super::hash(b"abc", &[]);
        assert_eq!(v["md5"], "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(v["crc32"], "352441c2");
        assert_eq!(v["sha256"], "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
