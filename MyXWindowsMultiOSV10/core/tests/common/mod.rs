//! A server without a screen, and what the tests do with it again and again.
#![allow(dead_code)]
use myx_core::host::{Headless, HostCmd, HostEvent};
use myx_core::{start, Config, Handle};
use std::net::TcpStream;
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use x11rb::connection::Connection;
use x11rb::protocol::xproto::*;
use x11rb::protocol::Event;
use x11rb::rust_connection::RustConnection;
use x11rb::wrapper::ConnectionExt as _;

static NEXT: AtomicU16 = AtomicU16::new(0);

pub struct Rig {
    pub h: Handle,
    pub host: Headless,
    pub display: u16,
}

impl Rig {
    pub fn with(cfg: Config) -> Rig {
        loop {
            let display = 60 + (std::process::id() % 8) as u16 * 40 + NEXT.fetch_add(1, Ordering::Relaxed);
            let host = Headless::new(800, 600);
            let copy = host.clone();
            match start(Config { display, ..cfg.clone() }, Arc::new(|_| {}), move |_| Box::new(copy)) {
                Ok(h) => return Rig { h, host, display },
                Err(_) if display < 400 => continue,
                Err(e) => panic!("{e}"),
            }
        }
    }
    pub fn new() -> Rig {
        Self::with(Config::default())
    }
    pub fn client(&self) -> RustConnection {
        x11rb::connect(Some(&format!("127.0.0.1:{}", self.display))).expect("connect").0
    }
    pub fn raw(&self) -> TcpStream {
        let s = TcpStream::connect(("127.0.0.1", 6000 + self.display)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        s
    }
    /// Waits for a command to the host.
    pub fn told<T>(&self, f: impl Fn(&HostCmd) -> Option<T>) -> T {
        let t = Instant::now();
        loop {
            if let Some(v) = self.host.log.lock().unwrap().iter().rev().find_map(&f) {
                return v;
            }
            assert!(t.elapsed() < Duration::from_secs(5), "the host was not told");
            std::thread::sleep(Duration::from_millis(5));
        }
    }
    pub fn ev(&self, e: HostEvent) {
        self.h.host_event(e);
    }
}

impl Drop for Rig {
    fn drop(&mut self) {
        self.h.stop();
    }
}

pub fn window(c: &RustConnection, parent: u32, r: (i16, i16, u16, u16), aux: CreateWindowAux) -> u32 {
    let id = c.generate_id().unwrap();
    c.create_window(0, id, parent, r.0, r.1, r.2, r.3, 0, WindowClass::INPUT_OUTPUT, 0, &aux).unwrap().check().unwrap();
    id
}
pub fn aux(back: u32, mask: EventMask) -> CreateWindowAux {
    CreateWindowAux::new().background_pixel(back).event_mask(mask)
}
pub fn pixel(c: &RustConnection, d: u32, x: i16, y: i16) -> u32 {
    let i = c.get_image(ImageFormat::Z_PIXMAP, d, x, y, 1, 1, !0).unwrap().reply().unwrap();
    u32::from_le_bytes(i.data[..4].try_into().unwrap())
}
/// All events so far.
pub fn events(c: &RustConnection) -> Vec<Event> {
    c.sync().unwrap();
    std::iter::from_fn(|| c.poll_for_event().unwrap()).collect()
}
pub fn gc(c: &RustConnection, d: u32, a: &CreateGCAux) -> u32 {
    let id = c.generate_id().unwrap();
    c.create_gc(id, d, a).unwrap().check().unwrap();
    id
}
