//! Listening mode: servers connect to this viewer (a reverse connection), on port 5500 by default.

use std::io;
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

pub struct Listener {
    pub port: u16,
    stop: Arc<AtomicBool>,
}

impl Listener {
    /// Listens on every address (IPv4 and, where possible, IPv6) and hands each server over.
    pub fn start(port: u16, on_connect: impl Fn(TcpStream) + Send + Sync + 'static) -> io::Result<Listener> {
        let v4 = TcpListener::bind(SocketAddr::from(([0, 0, 0, 0], port)))?;
        let port = v4.local_addr()?.port();
        let v6 = TcpListener::bind(SocketAddr::from(([0u16; 8], port))).ok();
        let stop = Arc::new(AtomicBool::new(false));
        let on_connect = Arc::new(on_connect);
        for l in std::iter::once(v4).chain(v6) {
            l.set_nonblocking(true)?;
            let stop = stop.clone();
            let on_connect = on_connect.clone();
            std::thread::Builder::new().name(format!("vnc-listen-{port}")).spawn(move || {
                while !stop.load(Ordering::Relaxed) {
                    match l.accept() {
                        Ok((s, _)) => {
                            let _ = s.set_nonblocking(false);
                            let _ = s.set_nodelay(true);
                            on_connect(s);
                        }
                        Err(e) if e.kind() == io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(100)),
                        Err(_) => std::thread::sleep(Duration::from_millis(250)),
                    }
                }
            })?;
        }
        Ok(Listener { port, stop })
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        self.stop();
    }
}
