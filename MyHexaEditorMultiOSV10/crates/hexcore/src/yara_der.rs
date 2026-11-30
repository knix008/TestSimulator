//! The certificates and signatures of pe.signatures: the DER reading and the Authenticode verification live in
//! crate::authenticode (shared with the `authenticode` engine method and the properties panel); this module only
//! names them for the pe module.
pub use crate::authenticode::{verify, Cert, Signature};
