//! Connections: listening, the opening handshake, and one reading and one writing thread per program.
use crate::server::{Config, Msg};
use crate::wire::{pad, Rd, Reply};
use std::io::{BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Sender, SyncSender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// A program that does not read its events is cut off when this much waits for it.
const MAX_WAITING: usize = 64 << 20;
/// The longest request: 16 MB with BIG-REQUESTS.
pub const MAX_REQUEST: usize = 16 << 20;

pub(crate) struct Setup {
    pub msb: bool,
    pub auth_name: Vec<u8>,
    pub auth_data: Vec<u8>,
}

/// Ends a connection, also under a thread that is waiting to read from it.
fn shut(sock: &TcpStream) {
    let _ = sock.shutdown(Shutdown::Both);
    // Windows leaves a read that has begun waiting until the program closes its own end: it is cancelled.
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawSocket;
        #[link(name = "kernel32")]
        extern "system" {
            fn CancelIoEx(file: *mut std::ffi::c_void, overlapped: *mut std::ffi::c_void) -> i32;
        }
        // SAFETY: the socket is open for as long as `sock` is borrowed.
        unsafe { CancelIoEx(sock.as_raw_socket() as _, std::ptr::null_mut()) };
    }
}

/// The reading end: the same socket (not a copy of it), so that `shut` reaches it.
struct Ear(Arc<TcpStream>);

impl Read for Ear {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        (&*self.0).read(buf)
    }
}

/// The server's end of one connection.
pub struct Link {
    sock: Arc<TcpStream>,
    out: Sender<Vec<u8>>,
    waiting: Arc<AtomicUsize>,
    /// Gives the reader the client's number once it is accepted.
    go: Sender<u32>,
    pub ip: IpAddr,
    pub addr: String,
    pub local: bool,
}

impl Link {
    /// Queues bytes; false when the program has stopped reading.
    pub fn write(&self, b: Vec<u8>) -> bool {
        let n = self.waiting.fetch_add(b.len(), Ordering::Relaxed) + b.len();
        let _ = self.out.send(b);
        n < MAX_WAITING
    }
    pub fn accept(&self, id: u32) {
        let _ = self.go.send(id);
    }
    pub fn refuse(self, reason: &str, msb: bool) {
        let mut r = Reply::raw(msb);
        r.u8(0).u8(reason.len() as u8).u16(11).u16(0).u16(reason.len().div_ceil(4) as u16).bytes(reason.as_bytes()).pad4();
        // The writer closes the connection once everything is out.
        let _ = self.out.send(r.b);
    }
    pub fn close(&self) {
        shut(&self.sock);
    }
}

pub(crate) struct Listeners {
    socks: Mutex<Vec<TcpListener>>,
    closed: Arc<AtomicBool>,
    /// Every thread that holds a socket of this port holds one of these.
    held: Arc<()>,
    pub port: u16,
}

impl Listeners {
    /// Opens the display's port. Loopback only, unless remote connections are wanted.
    pub fn open(cfg: &Config) -> std::io::Result<Self> {
        let port = 6000 + cfg.display;
        let (v4, v6) = if cfg.remote { (Ipv4Addr::UNSPECIFIED, Ipv6Addr::UNSPECIFIED) } else { (Ipv4Addr::LOCALHOST, Ipv6Addr::LOCALHOST) };
        // Windows lets a second program take one address of a port that another has on all of them.
        if TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, port).into(), Duration::from_millis(250)).is_ok() {
            return Err(std::io::ErrorKind::AddrInUse.into());
        }
        let first = TcpListener::bind((v4, port))?;
        let mut socks = vec![first];
        // IPv6 is a bonus: not every computer has it, and where one socket serves both it is taken already.
        socks.extend(TcpListener::bind((v6, port)));
        Ok(Listeners { socks: Mutex::new(socks), closed: Default::default(), held: Default::default(), port })
    }
    pub fn listen(&self, tx: SyncSender<Msg>) {
        for s in self.socks.lock().unwrap().iter() {
            let Ok(s) = s.try_clone() else { continue };
            let (tx, closed, held) = (tx.clone(), self.closed.clone(), self.held.clone());
            let _ = std::thread::Builder::new().name("x-listen".into()).spawn(move || {
                loop {
                    let got = s.accept();
                    if closed.load(Ordering::Relaxed) {
                        break;
                    }
                    match got {
                        Ok((sock, from)) => welcome(sock, from, tx.clone(), closed.clone(), held.clone()),
                        Err(_) => std::thread::sleep(Duration::from_millis(50)),
                    }
                }
                drop((s, held));
            });
        }
    }
    /// Stops listening: `accept` is woken by a connection of our own.
    pub fn close(&self) {
        if self.closed.swap(true, Ordering::Relaxed) {
            return;
        }
        for s in std::mem::take(&mut *self.socks.lock().unwrap()) {
            if let Ok(mut a) = s.local_addr() {
                if a.ip().is_unspecified() {
                    a.set_ip(if a.is_ipv4() { Ipv4Addr::LOCALHOST.into() } else { Ipv6Addr::LOCALHOST.into() });
                }
                let _ = TcpStream::connect_timeout(&a, Duration::from_millis(500));
            }
        }
    }
    /// After `close`, and once the server has let its programs go: waits until every socket is closed,
    /// so that the port can be opened again at once.
    pub fn wait_closed(&self) {
        let end = Instant::now() + Duration::from_secs(3);
        while Arc::strong_count(&self.held) > 1 && Instant::now() < end {
            std::thread::sleep(Duration::from_millis(2));
        }
    }
}

fn welcome(sock: TcpStream, from: SocketAddr, tx: SyncSender<Msg>, closed: Arc<AtomicBool>, held: Arc<()>) {
    let _ = sock.set_nodelay(true);
    let _ = std::thread::Builder::new().name("x-client".into()).spawn(move || {
        let _ = serve(sock, from, tx, &closed, &held);
        drop(held);
    });
}

/// Reads the first words of a program: given up after a while, and when the server stops.
struct Greeting<'a> {
    sock: &'a TcpStream,
    closed: &'a AtomicBool,
    end: Instant,
}

impl Read for Greeting<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        use std::io::ErrorKind::{TimedOut, WouldBlock};
        self.sock.set_read_timeout(Some(Duration::from_millis(100)))?;
        loop {
            match self.sock.read(buf) {
                Err(e) if matches!(e.kind(), TimedOut | WouldBlock) && !self.closed.load(Ordering::Relaxed) && Instant::now() < self.end => {}
                r => return r,
            }
        }
    }
}

fn serve(sock: TcpStream, from: SocketAddr, tx: SyncSender<Msg>, closed: &AtomicBool, held: &Arc<()>) -> std::io::Result<()> {
    let ip = from.ip().to_canonical();
    // Something that connects and says nothing must not stay forever.
    let mut greeting = Greeting { sock: &sock, closed, end: Instant::now() + Duration::from_secs(20) };
    let mut head = [0u8; 12];
    greeting.read_exact(&mut head)?;
    let msb = match head[0] {
        b'B' => true,
        b'l' => false,
        _ => return Ok(()),
    };
    let mut r = Rd::new(&head[6..], msb);
    let (n, d) = (r.u16().unwrap() as usize, r.u16().unwrap() as usize);
    let mut rest = vec![0u8; n + pad(n) + d + pad(d)];
    greeting.read_exact(&mut rest)?;
    let setup = Setup { msb, auth_name: rest[..n].to_vec(), auth_data: rest[n + pad(n)..][..d].to_vec() };
    sock.set_read_timeout(None)?;
    let sock = Arc::new(sock);
    let mut input = BufReader::with_capacity(1 << 16, Ear(sock.clone()));

    let (out, queue) = channel::<Vec<u8>>();
    let waiting = Arc::new(AtomicUsize::new(0));
    let (w, count, writer) = (sock.clone(), waiting.clone(), held.clone());
    std::thread::Builder::new().name("x-writer".into()).spawn(move || {
        while let Ok(b) = queue.recv() {
            if (&*w).write_all(&b).is_err() {
                break;
            }
            count.fetch_sub(b.len(), Ordering::Relaxed);
        }
        shut(&w);
        drop((w, writer));
    })?;
    let (go, accepted) = channel();
    let link = Link { sock, out, waiting, go, ip, addr: ip.to_string(), local: ip.is_loopback() };
    if tx.send(Msg::Connect(link, Box::new(setup))).is_err() {
        return Ok(());
    }
    let Ok(id) = accepted.recv() else { return Ok(()) };
    let _ = read(&mut input, msb, id, &tx);
    let _ = tx.send(Msg::Gone(id));
    Ok(())
}

/// Hands over whole requests, as many at a time as have arrived.
fn read(input: &mut BufReader<Ear>, msb: bool, id: u32, tx: &SyncSender<Msg>) -> std::io::Result<()> {
    let bad = || std::io::Error::from(std::io::ErrorKind::InvalidData);
    let mut batch = Vec::new();
    loop {
        let at = batch.len();
        batch.resize(at + 4, 0);
        input.read_exact(&mut batch[at..])?;
        let mut len = Rd::new(&batch[at + 2..], msb).u16().unwrap() as usize * 4;
        if len == 0 {
            batch.resize(at + 8, 0);
            input.read_exact(&mut batch[at + 4..])?;
            len = Rd::new(&batch[at + 4..], msb).u32().unwrap() as usize * 4;
            if !(8..=MAX_REQUEST).contains(&len) {
                return Err(bad());
            }
        }
        let have = batch.len();
        if at + len > have {
            batch.resize(at + len, 0);
            input.read_exact(&mut batch[have..])?;
        }
        if input.buffer().len() < 4 || batch.len() > 1 << 16 {
            if tx.send(Msg::Data(id, std::mem::take(&mut batch))).is_err() {
                return Ok(());
            }
        }
    }
}
