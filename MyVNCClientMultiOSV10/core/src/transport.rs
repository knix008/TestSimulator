//! The connection under the session: TCP, perhaps TLS (VeNCrypt) or AES-EAX (RSA-AES) on top.
//!
//! One thread reads and writes it: bytes to send wait in a queue that the reader writes out each
//! time it is about to read, and reads time out every few milliseconds so that the queue never waits
//! long. TLS and AES streams cannot be split in two, so this is how they are shared safely.

use std::collections::VecDeque;
use std::io::{self, ErrorKind, Read, Write};
use std::net::TcpStream;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

pub trait Stream: Read + Write + Send {}
impl<T: Read + Write + Send> Stream for T {}

pub fn is_timeout(e: &io::Error) -> bool {
    matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut)
}

/// How long one read waits before the queue gets its turn.
pub const POLL: Duration = Duration::from_millis(5);
/// The uploader waits while more than this is queued.
const QUEUE_HIGH: usize = 1 << 20;
/// At most this much is written per turn, so reading keeps going too.
const WRITE_TURN: usize = 256 * 1024;

/// What the session's other threads use to send.
pub struct Outbox {
    queue: Mutex<VecDeque<u8>>,
    room: Condvar,
    pub closed: AtomicBool,
    pub bytes_out: AtomicU64,
}

impl Outbox {
    pub fn new() -> Arc<Outbox> {
        Arc::new(Outbox { queue: Mutex::new(VecDeque::new()), room: Condvar::new(), closed: AtomicBool::new(false), bytes_out: AtomicU64::new(0) })
    }

    pub fn send(&self, data: &[u8]) {
        if self.closed.load(Ordering::Relaxed) {
            return;
        }
        self.queue.lock().unwrap().extend(data);
    }

    /// Sends after waiting for room (file uploads, so the queue does not swell).
    pub fn send_paced(&self, data: &[u8]) -> io::Result<()> {
        let mut q = self.queue.lock().unwrap();
        while q.len() > QUEUE_HIGH {
            if self.closed.load(Ordering::Relaxed) {
                return Err(io::Error::new(ErrorKind::NotConnected, "closed"));
            }
            q = self.room.wait_timeout(q, Duration::from_millis(50)).unwrap().0;
        }
        if self.closed.load(Ordering::Relaxed) {
            return Err(io::Error::new(ErrorKind::NotConnected, "closed"));
        }
        q.extend(data);
        Ok(())
    }

    pub fn pending(&self) -> usize {
        self.queue.lock().unwrap().len()
    }

    pub fn close(&self) {
        self.closed.store(true, Ordering::Relaxed);
        self.room.notify_all();
    }
}

/// The reading side: blocks like a plain stream, writes the queue out between reads.
pub struct Wire {
    stream: Box<dyn Stream>,
    pub outbox: Arc<Outbox>,
    pub bytes_in: Arc<AtomicU64>,
    pending_write: Vec<u8>,
}

impl Wire {
    pub fn new(stream: Box<dyn Stream>, outbox: Arc<Outbox>) -> Wire {
        Wire { stream, outbox, bytes_in: Arc::new(AtomicU64::new(0)), pending_write: Vec::new() }
    }

    fn flush_queue(&mut self) -> io::Result<()> {
        if self.pending_write.is_empty() {
            let mut q = self.outbox.queue.lock().unwrap();
            if q.is_empty() {
                return Ok(());
            }
            let n = q.len().min(WRITE_TURN);
            self.pending_write.extend(q.drain(..n));
            self.outbox.room.notify_all();
        }
        let mut done = 0;
        while done < self.pending_write.len() {
            match self.stream.write(&self.pending_write[done..]) {
                Ok(0) => return Err(io::Error::new(ErrorKind::WriteZero, "the server closed the connection")),
                Ok(n) => done += n,
                Err(e) if is_timeout(&e) => break,
                Err(e) => return Err(e),
            }
        }
        self.outbox.bytes_out.fetch_add(done as u64, Ordering::Relaxed);
        self.pending_write.drain(..done);
        if self.pending_write.is_empty() {
            self.stream.flush().or_else(|e| if is_timeout(&e) { Ok(()) } else { Err(e) })?;
        }
        Ok(())
    }
}

impl Read for Wire {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        loop {
            if self.outbox.closed.load(Ordering::Relaxed) {
                return Err(io::Error::new(ErrorKind::ConnectionAborted, "closed"));
            }
            self.flush_queue()?;
            match self.stream.read(buf) {
                Ok(0) => return Err(io::Error::new(ErrorKind::UnexpectedEof, "the server closed the connection")),
                Ok(n) => {
                    self.bytes_in.fetch_add(n as u64, Ordering::Relaxed);
                    return Ok(n);
                }
                Err(e) if is_timeout(&e) || e.kind() == ErrorKind::Interrupted => continue,
                Err(e) => return Err(e),
            }
        }
    }
}

/// The TCP connection, shared by the session's stream and whoever sets its timeouts or cuts it:
/// one socket handle, so a timeout set here is the one the reads see.
#[derive(Clone)]
pub struct Tcp(pub Arc<TcpStream>);

impl Read for Tcp {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        (&*self.0).read(buf)
    }
}

impl Write for Tcp {
    /// A write that times out has sent nothing. A plain send with a timeout cannot promise that: on Windows a
    /// send whose timeout expires may already have put some of the bytes on the line, and the caller, told
    /// "timed out", sends them again (an encrypted session then fails its check). So the send is non-blocking,
    /// which says exactly how much went, and the wait for room is done here, up to the socket's write timeout.
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let tcp = &*self.0;
        let limit = tcp.write_timeout().ok().flatten();
        let start = std::time::Instant::now();
        loop {
            tcp.set_nonblocking(true)?;
            let result = (&*self.0).write(buf);
            tcp.set_nonblocking(false)?;
            match result {
                Err(e) if e.kind() == ErrorKind::WouldBlock => {
                    if limit.is_some_and(|l| start.elapsed() >= l) {
                        return Err(io::Error::new(ErrorKind::TimedOut, "the connection did not take the data in time"));
                    }
                    std::thread::sleep(Duration::from_millis(1));
                }
                other => return other,
            }
        }
    }
    fn flush(&mut self) -> io::Result<()> {
        (&*self.0).flush()
    }
}

/// A TCP stream for the handshake: patient reads.
pub fn set_patient(tcp: &TcpStream) {
    let _ = tcp.set_read_timeout(Some(Duration::from_secs(30)));
    let _ = tcp.set_write_timeout(Some(Duration::from_secs(30)));
}

/// The TCP stream for the session: quick turns.
pub fn set_polling(tcp: &TcpStream) {
    let _ = tcp.set_read_timeout(Some(POLL));
    let _ = tcp.set_write_timeout(Some(Duration::from_millis(50)));
}
