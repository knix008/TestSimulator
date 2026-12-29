//! A TCP pipe for the live link, plain or with TLS (MQTT and OPC UA are spoken in the
//! page): open, write, close, and what arrives as `net-data` events. Only the main window uses it.
//! TLS trusts what the operating system trusts, or the one certificate the user accepted (`pin`).
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{Shutdown, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, ClientConnection, DigitallySignedStruct, SignatureScheme};
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, State, WebviewWindow};

#[derive(Default)]
pub struct Pipes {
    open: Arc<Mutex<HashMap<u32, Link>>>,
    next: AtomicU32,
}

#[derive(Clone, Serialize)]
struct NetEvent {
    id: u32,
    data: String,
    closed: bool,
}

/// Connects to the first address of the host that answers.
pub fn connect(host: &str, port: u16, timeout: Duration) -> Result<TcpStream, String> {
    let mut last = format!("{host}: no address");
    for address in (host, port).to_socket_addrs().map_err(|e| e.to_string())? {
        match TcpStream::connect_timeout(&address, timeout) {
            Ok(stream) => {
                let _ = stream.set_nodelay(true);
                let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
                return Ok(stream);
            }
            Err(error) => last = error.to_string(),
        }
    }
    Err(last)
}

/// One open connection; clones share it.
#[derive(Clone)]
pub enum Link {
    Plain(Arc<TcpStream>),
    Tls(Arc<TcpStream>, Arc<Mutex<ClientConnection>>),
}

impl Link {
    pub fn write(&self, bytes: &[u8]) -> Result<(), String> {
        match self {
            Link::Plain(stream) => (&**stream).write_all(bytes).map_err(|e| e.to_string()),
            Link::Tls(stream, tls) => {
                // The lock is held while sending: records must leave in the order they were sealed.
                let mut tls = tls.lock().map_err(|e| e.to_string())?;
                tls.writer().write_all(bytes).map_err(|e| e.to_string())?;
                flush(stream, &mut tls)
            }
        }
    }

    pub fn close(&self) {
        let (Link::Plain(stream) | Link::Tls(stream, _)) = self;
        if let Link::Tls(_, tls) = self {
            if let Ok(mut tls) = tls.lock() {
                tls.send_close_notify();
                let _ = flush(stream, &mut tls);
            }
        }
        let _ = stream.shutdown(Shutdown::Both);
    }

    /// Hands every piece that arrives to `out`, in order, until the other side closes.
    pub fn pump(&self, mut out: impl FnMut(&[u8])) {
        let (Link::Plain(stream) | Link::Tls(stream, _)) = self;
        let mut buffer = vec![0u8; 65536];
        if let Link::Tls(_, tls) = self {
            // What came along with the end of the handshake.
            let early = tls.lock().map(|mut tls| drain(&mut tls)).unwrap_or_default();
            if !early.is_empty() {
                out(&early);
            }
        }
        loop {
            let n = match (&**stream).read(&mut buffer) {
                Ok(0) => break,
                Ok(n) => n,
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            };
            let Link::Tls(_, tls) = self else {
                out(&buffer[..n]);
                continue;
            };
            let mut raw = &buffer[..n];
            while !raw.is_empty() {
                let Ok(mut tls) = tls.lock() else { return };
                let fine = tls.read_tls(&mut raw).is_ok() && tls.process_new_packets().is_ok();
                let _ = flush(stream, &mut tls);
                let plain = drain(&mut tls);
                drop(tls);
                if !plain.is_empty() {
                    out(&plain);
                }
                if !fine {
                    return;
                }
            }
        }
    }
}

fn flush(stream: &TcpStream, tls: &mut ClientConnection) -> Result<(), String> {
    while tls.wants_write() {
        tls.write_tls(&mut &*stream).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Everything readable now.
fn drain(tls: &mut ClientConnection) -> Vec<u8> {
    let mut plain = Vec::new();
    // It ends with "would block": all that arrived is out.
    let _ = tls.reader().read_to_end(&mut plain);
    plain
}

/// The system's check of a certificate; when it says no, the certificate the user accepted still
/// passes. A refused one is kept, so the user can be asked about it.
#[derive(Debug)]
struct Verifier {
    system: Arc<dyn ServerCertVerifier>,
    pin: Option<String>,
    refused: Mutex<Option<Vec<u8>>>,
}

/// "AB:12:…", as the page writes it.
fn fingerprint(cert: &[u8]) -> String {
    Sha256::digest(cert).iter().map(|x| format!("{x:02X}")).collect::<Vec<_>>().join(":")
}

impl ServerCertVerifier for Verifier {
    fn verify_server_cert(&self, cert: &CertificateDer<'_>, chain: &[CertificateDer<'_>], name: &ServerName<'_>, ocsp: &[u8], now: UnixTime) -> Result<ServerCertVerified, rustls::Error> {
        self.system.verify_server_cert(cert, chain, name, ocsp, now).or_else(|error| {
            if self.pin.as_deref() == Some(fingerprint(cert).as_str()) {
                return Ok(ServerCertVerified::assertion());
            }
            if let Ok(mut refused) = self.refused.lock() {
                *refused = Some(cert.to_vec());
            }
            Err(error)
        })
    }
    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.system.verify_tls12_signature(message, cert, dss)
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.system.verify_tls13_signature(message, cert, dss)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.system.supported_verify_schemes()
    }
}

/// Shakes hands. An unknown certificate gives the error `cert:<base64 of it>`.
pub fn secure(stream: TcpStream, host: &str, pin: Option<String>, timeout: Duration) -> Result<Link, String> {
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let system = Arc::new(rustls_platform_verifier::Verifier::new(provider.clone()).map_err(|e| e.to_string())?);
    let verifier = Arc::new(Verifier { system, pin, refused: Mutex::new(None) });
    let config = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(verifier.clone())
        .with_no_client_auth();
    let name = ServerName::try_from(host.to_string()).map_err(|e| e.to_string())?;
    let mut tls = ClientConnection::new(Arc::new(config), name).map_err(|e| e.to_string())?;
    stream.set_read_timeout(Some(timeout)).map_err(|e| e.to_string())?;
    while tls.is_handshaking() {
        if let Err(error) = tls.complete_io(&mut &stream) {
            let refused = verifier.refused.lock().ok().and_then(|mut x| x.take());
            return Err(refused.map_or_else(|| error.to_string(), |cert| format!("cert:{}", STANDARD.encode(cert))));
        }
    }
    stream.set_read_timeout(None).map_err(|e| e.to_string())?;
    Ok(Link::Tls(Arc::new(stream), Arc::new(Mutex::new(tls))))
}

fn only_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" { Ok(()) } else { Err("not allowed".into()) }
}

/// Opens a connection. The page calls `net_start` once it listens to the events of this id.
#[tauri::command]
pub async fn net_open(window: WebviewWindow, pipes: State<'_, Pipes>, host: String, port: u16, tls: Option<bool>, pin: Option<String>) -> Result<u32, String> {
    only_main(&window)?;
    let timeout = Duration::from_secs(6);
    let link = tauri::async_runtime::spawn_blocking(move || {
        let stream = connect(&host, port, timeout)?;
        if tls == Some(true) { secure(stream, &host, pin, timeout) } else { Ok(Link::Plain(Arc::new(stream))) }
    })
        .await
        .map_err(|e| e.to_string())??;
    let id = pipes.next.fetch_add(1, Ordering::Relaxed) + 1;
    pipes.open.lock().map_err(|e| e.to_string())?.insert(id, link);
    Ok(id)
}

#[tauri::command]
pub async fn net_start(app: AppHandle, window: WebviewWindow, pipes: State<'_, Pipes>, id: u32) -> Result<(), String> {
    only_main(&window)?;
    let link = pipes.open.lock().map_err(|e| e.to_string())?.get(&id).ok_or("closed")?.clone();
    let open = pipes.open.clone();
    std::thread::spawn(move || {
        link.pump(|bytes| {
            let _ = app.emit_to("main", "net-data", NetEvent { id, data: STANDARD.encode(bytes), closed: false });
        });
        if let Ok(mut open) = open.lock() {
            open.remove(&id);
        }
        let _ = app.emit_to("main", "net-data", NetEvent { id, data: String::new(), closed: true });
    });
    Ok(())
}

#[tauri::command]
pub async fn net_write(window: WebviewWindow, pipes: State<'_, Pipes>, id: u32, data: String) -> Result<(), String> {
    only_main(&window)?;
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    let link = pipes.open.lock().map_err(|e| e.to_string())?.get(&id).ok_or("closed")?.clone();
    link.write(&bytes)
}

#[tauri::command]
pub async fn net_close(window: WebviewWindow, pipes: State<'_, Pipes>, id: u32) -> Result<(), String> {
    only_main(&window)?;
    let link = pipes.open.lock().map_err(|e| e.to_string())?.remove(&id);
    if let Some(link) = link {
        link.close();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn a_pipe_carries_bytes_both_ways_and_ends_when_the_server_closes() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        let echo = std::thread::spawn(move || {
            let (mut s, _) = server.accept().unwrap();
            let mut got = vec![0u8; 200_000];
            s.read_exact(&mut got).unwrap();
            s.write_all(&got).unwrap();
        });
        let link = Link::Plain(Arc::new(connect("127.0.0.1", port, Duration::from_secs(2)).unwrap()));
        let sent: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
        link.write(&sent).unwrap();
        let mut back = Vec::new();
        link.pump(|b| back.extend_from_slice(b));
        echo.join().unwrap();
        assert!(back == sent);
    }

    /// A TLS server with a certificate nobody knows, which sends back what it gets.
    fn tls_echo(connections: usize, size: usize) -> (u16, Vec<u8>, std::thread::JoinHandle<()>) {
        let made = rcgen::generate_simple_self_signed(vec!["localhost".to_string()]).unwrap();
        let cert = made.cert.der().to_vec();
        let key = rustls::pki_types::PrivateKeyDer::Pkcs8(made.signing_key.serialize_der().into());
        let config = rustls::ServerConfig::builder_with_provider(Arc::new(rustls::crypto::aws_lc_rs::default_provider()))
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(vec![CertificateDer::from(cert.clone())], key)
            .unwrap();
        let config = Arc::new(config);
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        let work = std::thread::spawn(move || {
            for _ in 0..connections {
                let (socket, _) = server.accept().unwrap();
                let mut s = rustls::StreamOwned::new(rustls::ServerConnection::new(config.clone()).unwrap(), socket);
                let mut got = vec![0u8; size];
                // A client that refuses the certificate leaves here.
                if s.write_all(b"hello").and_then(|_| s.read_exact(&mut got)).is_ok() {
                    s.write_all(&got).unwrap();
                    s.conn.send_close_notify();
                    s.flush().unwrap();
                }
            }
        });
        (port, cert, work)
    }

    #[test]
    fn tls_asks_about_an_unknown_certificate_and_carries_bytes_once_it_is_accepted() {
        let wait = Duration::from_secs(5);
        let (port, cert, server) = tls_echo(3, 200_000);
        let open = |pin: Option<String>| secure(connect("127.0.0.1", port, wait).unwrap(), "localhost", pin, wait);
        assert_eq!(open(None).err(), Some(format!("cert:{}", STANDARD.encode(&cert))));
        assert!(open(Some(fingerprint(b"another one"))).err().unwrap().starts_with("cert:"));
        let link = open(Some(fingerprint(&cert))).unwrap();
        let sent: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
        let writer = link.clone();
        let copy = sent.clone();
        let sending = std::thread::spawn(move || copy.chunks(7000).for_each(|part| writer.write(part).unwrap()));
        let mut back = Vec::new();
        link.pump(|b| back.extend_from_slice(b));
        sending.join().unwrap();
        server.join().unwrap();
        assert!(back.starts_with(b"hello") && back[5..] == sent);
    }

    #[test]
    fn a_closed_port_is_an_error() {
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        assert!(connect("127.0.0.1", port, Duration::from_millis(500)).is_err());
    }
}
