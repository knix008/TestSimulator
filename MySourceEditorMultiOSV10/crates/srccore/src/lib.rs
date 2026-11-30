//! MySourceEditor's core (Rust), shared by the desktop backend (src-tauri) and the web build (crates/srcwasm):
//! languages and a tokenizer, a symbol parser for ~50 languages, the project symbol database (definitions,
//! references, callers and callees, class hierarchy, completion), find and replace, text operations, encodings,
//! formatting, compare and checksums. `Engine::call(method, args)` is the JSON API the page uses.
pub mod diff;
pub mod encoding;
pub mod engine;
pub mod format;
pub mod hash;
pub mod index;
pub mod lang;
pub mod lexer;
pub mod search;
pub mod symbols;
pub mod textops;

pub use engine::Engine;
