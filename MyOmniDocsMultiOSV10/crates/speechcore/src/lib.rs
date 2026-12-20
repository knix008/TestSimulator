//! MyOmniDocs dictation: turning speech into text on the user's own computer.
//!
//! No sound leaves the machine: the model is a file the user downloads once, and everything here is
//! plain Rust that runs natively on the desktop and as WebAssembly in the browser (crates/speech-wasm).
//! [`Model`] reads the file, [`Session`] follows a dictation as it happens.

pub mod math;
mod model;
mod session;
mod text;

pub use model::{Model, RATE};
pub use session::{read_wav, Event, Options, Resampler, Session};
pub use text::{quiet_pieces, spoken_marks, transcribe, Heard};
