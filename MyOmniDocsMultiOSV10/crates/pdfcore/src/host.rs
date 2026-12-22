//! Services the host application gives the PDF core: fonts, trusted root certificates, a way to reach a
//! time-stamp server, and keys kept by the system or a token. The web build has none of these unless the
//! page passes data in.

use std::sync::OnceLock;

pub use crate::fonts::set_provider as set_font_provider;

type Roots = Box<dyn Fn() -> Vec<Vec<u8>> + Send + Sync>;
type Post = Box<dyn Fn(&str, &[u8]) -> Result<Vec<u8>, String> + Send + Sync>;

static ROOTS_FN: OnceLock<Roots> = OnceLock::new();
static ROOTS: OnceLock<Vec<Vec<u8>>> = OnceLock::new();
static TSA: OnceLock<Post> = OnceLock::new();
static KEYS: OnceLock<KeyStore> = OnceLock::new();

/// Signing keys the system keeps (its certificate store, the keychain) or a token holds (PKCS #11).
pub struct KeyStore {
    /// The signing identities: `args` has `library` (a token's module) and `pin`; each item is
    /// `{ store, handle, cert (base64 DER), chain: [base64] }`.
    pub list: Box<dyn Fn(&serde_json::Value) -> Result<Vec<serde_json::Value>, String> + Send + Sync>,
    /// A signature over a SHA-256 hash (`store`, `handle`, `pin`, hash, RSA or not): PKCS #1 v1.5 for RSA,
    /// `r ‖ s` or DER for ECDSA.
    #[allow(clippy::type_complexity)]
    pub sign: Box<dyn Fn(&str, &str, &str, &[u8; 32], bool) -> Result<Vec<u8>, String> + Send + Sync>,
}

/// Lets the core list and use the keys the host can reach.
pub fn set_key_store(k: KeyStore) {
    let _ = KEYS.set(k);
}

pub(crate) fn key_store() -> Option<&'static KeyStore> {
    KEYS.get()
}

/// The system's trusted root certificates (DER), read once when first needed.
pub fn set_system_roots(f: impl Fn() -> Vec<Vec<u8>> + Send + Sync + 'static) {
    let _ = ROOTS_FN.set(Box::new(f));
}

pub(crate) fn system_roots() -> &'static [Vec<u8>] {
    ROOTS.get_or_init(|| ROOTS_FN.get().map(|f| f()).unwrap_or_default())
}

/// Sends a time-stamp request (DER) to a server address and returns the response (DER).
pub fn set_timestamp_client(f: impl Fn(&str, &[u8]) -> Result<Vec<u8>, String> + Send + Sync + 'static) {
    let _ = TSA.set(Box::new(f));
}

pub(crate) fn timestamp_client() -> Option<&'static Post> {
    TSA.get()
}
