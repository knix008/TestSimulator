//! Terminals at doors: the words of the protocol they share with the server, and a terminal made of
//! software. The server uses it as the virtual terminal, the camera program as its face terminal.
pub mod device;
pub mod osdp;
pub mod wiegand;
pub mod journal;
pub mod store;
pub mod words;

pub fn md5(s: &str) -> String { use md5::Digest; net::hex(&md5::Md5::digest(s.as_bytes())) }
pub fn local_time() -> String { chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string() }
