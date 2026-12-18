//! Services the host application gives the PDF core: fonts, trusted root certificates and a way to
//! reach a time-stamp server. The web build has none of these unless the page passes data in.

use std::sync::OnceLock;

pub use crate::fonts::set_provider as set_font_provider;

type Roots = Box<dyn Fn() -> Vec<Vec<u8>> + Send + Sync>;
type Post = Box<dyn Fn(&str, &[u8]) -> Result<Vec<u8>, String> + Send + Sync>;

static ROOTS_FN: OnceLock<Roots> = OnceLock::new();
static ROOTS: OnceLock<Vec<Vec<u8>>> = OnceLock::new();
static TSA: OnceLock<Post> = OnceLock::new();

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
