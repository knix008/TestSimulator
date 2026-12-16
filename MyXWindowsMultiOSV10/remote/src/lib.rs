//! Other systems: finding them on the network, and starting their X programs over SSH.
pub mod find;
mod ssh;
mod wsl;
pub mod xdmcp;

pub use ssh::{Auth, Notice, Refused, Ssh, Target, XServer};
pub use wsl::Wsl;
