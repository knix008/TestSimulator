//! MyVNCServer engine: a VNC (RFB 3.3 / 3.7 / 3.8) server for Windows, macOS and Linux with every
//! standard encoding, password, user, TLS and RSA-AES security, file transfer, chat, clipboard,
//! access rules, reverse connections, a browser viewer and a browser admin console.

pub mod acl;
pub mod api;
pub mod clipboard;
pub mod config;
pub mod encode;
pub mod events;
pub mod filexfer;
pub mod frame;
pub mod http;
pub mod identity;
pub mod platform;
pub mod proto;
pub mod security;
pub mod server;
pub mod service;
pub mod session;
pub mod system;
pub mod transport;
pub mod webfiles;

pub use config::Config;
pub use server::Server;
