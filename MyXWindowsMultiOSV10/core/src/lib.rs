//! MyXWindows' engine: an X11 display server that shows every program in a window of this computer.
//! `start` runs it; a `host::Host` shows its windows and reports the input.
mod blend;
mod clip;
mod damage;
mod event;
mod ext;
pub mod font;
mod gfx;
mod glx;
pub mod host;
mod input;
pub mod keys;
mod look;
mod manager;
mod misc;
mod net;
mod paint;
mod randr;
mod raster;
pub mod region;
mod render;
mod server;
mod shape;
pub mod surface;
mod sync;
mod window;
mod wire;
mod xinput;
mod xkb;

pub use server::{start, ClientInfo, Config, Handle, Log, Logger};
