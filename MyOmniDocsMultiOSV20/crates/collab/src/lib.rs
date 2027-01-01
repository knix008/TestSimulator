//! MyOmniDocs co-editing.
//!
//! - `rga`: a replicated list (a sequence CRDT) that ends the same for everyone whatever order the
//!   changes arrive in.
//! - `wdoc`: the word processor's body as blocks of atoms on top of it, with the `collab.*` requests
//!   in `api` (omnicore routes them, so the browser runs the same code as WebAssembly).
//! - `server` (feature "server"): the session server the desktop host starts. It orders every
//!   change, keeps the snapshot and the changes since, serves the web build to browsers that join,
//!   and carries presence and chat.

pub mod api;
pub mod rga;
#[cfg(feature = "server")]
pub mod server;
pub mod wdoc;
