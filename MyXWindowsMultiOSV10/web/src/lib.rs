//! The management page and the X windows in a browser. A browser shows the windows on its page; where the
//! system has no windows of our own making (Linux, macOS) each X window is a web view with the same content.
mod http;
mod pixels;
mod stage;
mod ws;

pub use pixels::unpng;
pub use ws::{base64, unbase64};

pub use http::{field, hash, random, Door, Lock, Web};
pub use stage::{Shell, Stage};
