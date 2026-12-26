//! What must not lie about readable is encrypted with a key kept in a file of its own.
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use std::path::Path;

/// The second part is the key again, for signing.
pub struct Vault(XChaCha20Poly1305, [u8; 32]);

impl Vault {
    pub fn open(file: &Path) -> std::io::Result<Vault> {
        let key: [u8; 32] = match std::fs::read(file) {
            Ok(b) => b.try_into().map_err(|_| std::io::Error::other(format!("{} is damaged", file.display())))?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let k = crate::random::<32>();
                let mut how = std::fs::OpenOptions::new();
                how.write(true).create_new(true);
                #[cfg(unix)]
                std::os::unix::fs::OpenOptionsExt::mode(&mut how, 0o600);
                std::io::Write::write_all(&mut how.open(file)?, &k)?;
                k
            }
            Err(e) => return Err(e),
        };
        Ok(Vault(XChaCha20Poly1305::new((&key).into()), key))
    }
    pub fn lock(&self, plain: &[u8]) -> Vec<u8> {
        let nonce = crate::random::<24>();
        let mut out = nonce.to_vec();
        out.extend(self.0.encrypt(XNonce::from_slice(&nonce), plain).expect("encryption"));
        out
    }
    /// Shows later that this text came from here. 128 bits, as small letters and digits.
    pub fn sign(&self, text: &str) -> String {
        use hmac::Mac;
        let mut m = <hmac::Hmac<sha2::Sha256> as Mac>::new_from_slice(&self.1).expect("any length is a key");
        m.update(b"sign:");
        m.update(text.as_bytes());
        crate::hex(&m.finalize().into_bytes()[..16])
    }
    pub fn unlock(&self, b: &[u8]) -> Option<Vec<u8>> {
        (b.len() > 24).then(|| self.0.decrypt(XNonce::from_slice(&b[..24]), &b[24..]).ok())?
    }
}
