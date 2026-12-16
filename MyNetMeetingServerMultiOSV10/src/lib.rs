//! MyNetMeetingServer: the meeting server. One port carries HTTP/HTTPS and the clients'
//! WebSocket (TCP), STUN (UDP); LAN discovery answers on its own UDP port. See PROTOCOL.md.

pub mod accounts;
pub mod admin;
pub mod api;
pub mod ai;
pub mod boards;
pub mod caldav;
pub mod calendar;
pub mod clips;
pub mod cluster;
pub mod config;
pub mod cues;
pub mod db;
pub mod docs;
pub mod conn;
pub mod groups;
pub mod http;
pub mod h323;
pub mod h323ras;
pub mod hub;
mod hub_docs;
mod hub_ext;
mod hub_plus;
pub mod jose;
pub mod ldap;
pub mod layers;
pub mod mail;
pub mod media;
pub mod model;
pub mod outnet;
pub mod per;
pub mod push;
pub mod retention;
pub mod rtmp;
pub mod saml;
pub mod scim;
pub mod sip;
pub mod sipvideo;
pub mod sso;
pub mod srec;
pub mod store;
pub mod sfu;
pub mod stun;
pub mod teamchat;
pub mod totp;
pub mod turn;
pub mod xmlsig;
pub mod tls;
pub mod webm;
pub mod wait;
pub mod watch;
pub mod webhook;
pub mod ws;

use config::{Config, Log};
use hub::Hub;
use std::net::{TcpListener, UdpSocket};
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::{Arc, RwLock};
use std::time::Duration;

/// The server's TLS settings (HTTPS, WSS): made at start, replaced when the certificate changes.
static TLS: RwLock<Option<Arc<rustls::ServerConfig>>> = RwLock::new(None);

pub fn tls_config() -> Option<Arc<rustls::ServerConfig>> {
    TLS.read().ok().and_then(|t| t.clone())
}

pub fn set_tls_config(config: Arc<rustls::ServerConfig>) {
    if let Ok(mut t) = TLS.write() {
        *t = Some(config);
    }
}

pub struct Options {
    pub data_dir: PathBuf,
    /// The browser client's folder, instead of the settings' (command line, tests).
    pub web_root: Option<PathBuf>,
    pub port: Option<u16>,
    pub quiet: bool,
    /// Keep the settings in memory only (tests).
    pub ephemeral: bool,
    /// The SIP port for joining by phone, instead of the settings' (0 = off).
    pub sip_port: Option<u16>,
    /// The H.323 port for room systems, instead of the settings' (0 = off).
    pub h323_port: Option<u16>,
    /// The AI service, instead of the settings' (tests).
    pub ai_url: Option<String>,
    /// Open the sockets now (false: the caller does, with `bind`, and shows what went wrong).
    pub listen: bool,
}

pub struct Running {
    pub hub: Arc<Hub>,
    pub port: u16,
}

/// Starts the server's threads and returns at once.
pub fn start(options: Options) -> Result<Running, String> {
    let cfg_path = options.data_dir.join("server.json");
    let mut cfg = if options.ephemeral { Config::default() } else { Config::load(&cfg_path) };
    if let Some(port) = options.port {
        cfg.port = port;
    }
    if let Some(port) = options.sip_port {
        cfg.sip_port = port;
    }
    if let Some(port) = options.h323_port {
        cfg.h323_port = port;
    }
    if let Some(url) = &options.ai_url {
        cfg.ai_url.clone_from(url);
    }
    // Defaults that changed since the settings were stored (the console's admin / admin, accounts).
    if !options.ephemeral && cfg.migrate() {
        let _ = cfg.save(&cfg_path);
    }
    // This server's id in a cluster: made once, kept in the settings.
    if cfg.cluster_id.is_empty() {
        cfg.cluster_id = config::new_salt()[..12].to_string();
        if !options.ephemeral {
            let _ = cfg.save(&cfg_path);
        }
    }
    let identity = tls::load_or_create(&options.data_dir, &config::host_name())?;
    set_tls_config(identity.config.clone());
    let log = Arc::new(Log::new(options.quiet));
    // The records go to the database the settings choose (SQLite at first); one that cannot be
    // reached leaves them in files, and the console says why.
    if !options.ephemeral {
        match db::open_configured(&cfg, &options.data_dir) {
            Ok(mut d) => {
                let version = d.version().unwrap_or_default();
                store::attach(&options.data_dir, &cfg.db_kind, d);
                log.info(format!("Records are kept in {version}"));
            }
            Err(e) => {
                store::detach(&options.data_dir);
                log.error(format!("The database ({}) cannot be used, the records stay in files: {e}", cfg.db_kind));
            }
        }
    }
    let hub = Arc::new(Hub::new(cfg.clone(), (!options.ephemeral).then_some(cfg_path), options.data_dir.clone(), log.clone(), identity.fingerprint.clone(), options.web_root));
    let _ = hub.this.set(Arc::downgrade(&hub));
    let _ = std::fs::remove_dir_all(options.data_dir.join("files"));
    let port = if options.listen { bind(&hub)? } else { cfg.port };
    if !options.ephemeral {
        match UdpSocket::bind(("0.0.0.0", stun::DISCOVERY_PORT)) {
            Ok(sock) => {
                let h = hub.clone();
                std::thread::spawn(move || stun::run_discovery(h, sock));
            }
            Err(e) => log.warn(format!("LAN discovery on UDP {} is not available: {e}", stun::DISCOVERY_PORT)),
        }
    }
    let h = hub.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(1));
        h.tick();
    });
    cluster::start(hub.clone());
    log.info(format!("Certificate fingerprint {}", identity.fingerprint));
    Ok(Running { hub, port })
}

/// Opens the server's sockets with the settings as they are now: the meeting port (TCP, and UDP for
/// STUN) and the SIP port. The old sockets close only when the new ones are open, so a port that is
/// taken leaves the server as it was. Meetings and connections go on. Returns the port.
pub fn bind(hub: &Arc<Hub>) -> Result<u16, String> {
    let mut cfg = hub.cfg();
    let addr: &'static str = if cfg.public { "0.0.0.0" } else { "127.0.0.1" };
    let mut held = hub.sockets.lock().unwrap();
    if cfg.port == 0 {
        hub.auto_port.store(true, Ordering::Relaxed);
    } else if held.as_ref().is_none_or(|b| b.port != cfg.port) {
        hub.auto_port.store(false, Ordering::Relaxed);
    }
    // Sockets on the same address and port as now are reused (a change of the SIP port alone, a
    // restart); others are opened new, waiting a moment for ones `unbind` let go of to close.
    let same = held.as_ref().filter(|b| b.addr == addr && cfg.port != 0 && b.port == cfg.port);
    let listener = match same.and_then(|b| b.tcp.try_clone().ok()) {
        Some(l) => l,
        None => retry(|| TcpListener::bind((addr, cfg.port))).map_err(|e| format!("port {}: {e}", cfg.port))?,
    };
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let stun = match same.and_then(|b| b.udp.as_ref()).and_then(|u| u.try_clone().ok()) {
        Some(u) => Ok(u),
        None => retry(|| UdpSocket::bind((addr, port))),
    };
    let same_sip = held.as_ref().filter(|b| b.addr == addr && cfg.sip_port != 0 && b.sip_port == cfg.sip_port).and_then(|b| b.sip.as_ref()).and_then(|u| u.try_clone().ok());
    let sip = match (cfg.sip_port, same_sip) {
        (0, _) => None,
        (_, Some(u)) => Some(Ok(u)),
        (p, None) => Some(retry(|| UdpSocket::bind((addr, p)))),
    };
    let same_h323 = held.as_ref().filter(|b| b.addr == addr && cfg.h323_port != 0 && b.h323_port == cfg.h323_port).and_then(|b| b.h323.as_ref()).and_then(|l| l.try_clone().ok());
    let h323 = match (cfg.h323_port, same_h323) {
        (0, _) => None,
        (_, Some(l)) => Some(Ok(l)),
        (p, None) => Some(retry(|| TcpListener::bind((addr, p)))),
    };
    *held = Some(hub::Bound {
        addr,
        port,
        tcp: listener.try_clone().map_err(|e| e.to_string())?,
        udp: stun.as_ref().ok().and_then(|u| u.try_clone().ok()),
        sip_port: cfg.sip_port,
        sip: sip.as_ref().and_then(|r| r.as_ref().ok()).and_then(|u| u.try_clone().ok()),
        h323_port: cfg.h323_port,
        h323: h323.as_ref().and_then(|r| r.as_ref().ok()).and_then(|l| l.try_clone().ok()),
    });
    drop(held);
    // From here on the new sockets serve; the old threads see the new generation and stop.
    let generation = hub.generation.fetch_add(1, Ordering::SeqCst) + 1;
    if cfg.port != port {
        cfg.port = port;
        let mut c = hub.cfg.lock().unwrap();
        c.port = port;
        if let Some(path) = &hub.cfg_path {
            let _ = c.save(path);
        }
    }
    let h = hub.clone();
    std::thread::spawn(move || {
        while h.generation.load(Ordering::SeqCst) == generation {
            match listener.accept() {
                Ok((stream, _)) => {
                    let _ = stream.set_nonblocking(false);
                    let h = h.clone();
                    std::thread::spawn(move || http::serve(h, stream));
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(25)),
                Err(_) => std::thread::sleep(Duration::from_millis(100)),
            }
        }
    });
    match stun {
        Ok(sock) => {
            let h = hub.clone();
            std::thread::spawn(move || stun::run_stun(h, sock, generation));
        }
        Err(e) => hub.log.warn(format!("STUN on UDP {port} is not available: {e}")),
    }
    hub.sip_port.store(0, Ordering::Relaxed);
    match sip {
        Some(Ok(sock)) => {
            hub.sip_port.store(sock.local_addr().map(|a| a.port()).unwrap_or(cfg.sip_port), Ordering::Relaxed);
            let h = hub.clone();
            std::thread::spawn(move || sip::run_sip(h, sock, generation));
        }
        Some(Err(e)) => hub.log.warn(format!("Joining by phone (SIP on UDP {}) is not available: {e}", cfg.sip_port)),
        None => {}
    }
    hub.h323_port.store(0, Ordering::Relaxed);
    match h323 {
        Some(Ok(listener)) => {
            hub.h323_port.store(listener.local_addr().map(|a| a.port()).unwrap_or(cfg.h323_port), Ordering::Relaxed);
            let h = hub.clone();
            std::thread::spawn(move || h323::run_h323(h, listener, generation));
        }
        Some(Err(e)) => hub.log.warn(format!("Room systems (H.323 on TCP {}) are not available: {e}", cfg.h323_port)),
        None => {}
    }
    // The media router: its own UDP port on this computer's addresses (the meeting port + 2 unless set).
    *hub.sfu.lock().unwrap() = None;
    if cfg.sfu {
        let ips = sfu::local_addresses();
        // A system-picked meeting port gets a system-picked media port: port + 2 may be another's.
        let want = if cfg.media_port != 0 {
            cfg.media_port
        } else if hub.auto_port.load(Ordering::Relaxed) {
            0
        } else {
            port.checked_add(2).unwrap_or(0)
        };
        let opened = retry(|| sfu::open(&ips, want)).or_else(|_| sfu::open(&ips, 0));
        match opened {
            Ok(socks) if !socks.is_empty() => {
                let p = socks[0].local_addr().map(|a| a.port()).unwrap_or(0);
                *hub.sfu.lock().unwrap() = Some(sfu::start(hub, socks, generation, cfg.public));
                hub.log.info(format!("Media router (large meetings): UDP port {p}"));
            }
            Ok(_) => {}
            Err(e) => hub.log.warn(format!("The media router is not available: {e}")),
        }
    }
    hub.listening.store(true, Ordering::SeqCst);
    hub.log.info(format!("{} v{} listening on {}port {port} (HTTP, HTTPS, WebSocket, STUN, TURN)", cfg.name, hub::VERSION, if cfg.public { "" } else { "this computer only, " }));
    let sip = hub.sip_port.load(Ordering::Relaxed);
    if sip != 0 {
        hub.log.info(format!("Joining by phone: SIP on UDP port {sip}"));
    }
    let h323 = hub.h323_port.load(Ordering::Relaxed);
    if h323 != 0 {
        hub.log.info(format!("Room systems: H.323 on TCP port {h323}"));
    }
    h323ras::start(hub, generation);
    Ok(port)
}

/// Opens a socket; one in use is tried again for a second (a thread of the old sockets may still hold it).
fn retry<T>(open: impl Fn() -> std::io::Result<T>) -> std::io::Result<T> {
    let mut tries = 0;
    loop {
        match open() {
            Err(e) if e.kind() == std::io::ErrorKind::AddrInUse && tries < 20 => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(50));
            }
            other => return other,
        }
    }
}

/// Stops serving: every meeting ends, every connection closes and the sockets close. `bind` starts again.
pub fn unbind(hub: &Arc<Hub>) {
    hub.close_everything();
    hub.turn.clear();
    *hub.sockets.lock().unwrap() = None;
    *hub.sfu.lock().unwrap() = None;
    hub.generation.fetch_add(1, Ordering::SeqCst);
    hub.sip_port.store(0, Ordering::Relaxed);
    hub.h323_port.store(0, Ordering::Relaxed);
    if let Some(ras) = hub.ras.lock().unwrap().take() {
        ras.stop.store(true, Ordering::SeqCst);
    }
    hub.listening.store(false, Ordering::SeqCst);
    hub.log.info("The server stopped (no meetings, no connections)");
}
