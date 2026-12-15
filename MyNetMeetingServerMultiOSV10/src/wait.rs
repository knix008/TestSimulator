//! Reading a socket with a time limit, without Windows losing the connection or the data.
//!
//! The loops here read with a short timeout (10 ms) so that one thread can both listen and send. On
//! Windows that timeout (SO_RCVTIMEO) races with the data: when bytes come at the very moment the
//! read gives up, recv fails with ERROR_IO_PENDING (997) and the bytes are gone. A person then fell
//! out of their meeting now and then, or a message was missing. So the socket is asked first
//! (WSAPoll) whether there is something to read, and only then read. Elsewhere the timeout is safe.

use std::io::{self, Read, Write};
use std::net::{SocketAddr, TcpStream, UdpSocket};
#[cfg(windows)]
use std::time::Duration;

#[cfg(windows)]
fn readable(socket: std::os::windows::io::RawSocket, timeout: Duration) -> io::Result<()> {
    #[repr(C)]
    struct PollFd {
        fd: usize,
        events: i16,
        revents: i16,
    }
    #[link(name = "ws2_32")]
    extern "system" {
        fn WSAPoll(fds: *mut PollFd, count: u32, timeout: i32) -> i32;
    }
    const POLLIN: i16 = 0x0300;
    let ms = timeout.as_millis().clamp(1, i32::MAX as u128) as i32;
    let mut fd = PollFd { fd: socket as usize, events: POLLIN, revents: 0 };
    // SAFETY: one valid PollFd (the layout of WSAPOLLFD) that lives through the call.
    match unsafe { WSAPoll(&mut fd, 1, ms) } {
        0 => Err(io::ErrorKind::TimedOut.into()),
        n if n < 0 => Err(io::Error::last_os_error()),
        // Data, the end, or an error: the read says which.
        _ => Ok(()),
    }
}

/// Reads what is there, waiting at most the socket's read timeout (then `TimedOut`).
pub fn read(mut s: &TcpStream, buf: &mut [u8]) -> io::Result<usize> {
    #[cfg(windows)]
    if let Some(t) = s.read_timeout()? {
        readable(std::os::windows::io::AsRawSocket::as_raw_socket(s), t)?;
    }
    s.read(buf)
}

/// One datagram, waiting at most the socket's read timeout (then `TimedOut`).
pub fn recv_from(s: &UdpSocket, buf: &mut [u8]) -> io::Result<(usize, SocketAddr)> {
    #[cfg(windows)]
    if let Some(t) = s.read_timeout()? {
        readable(std::os::windows::io::AsRawSocket::as_raw_socket(s), t)?;
    }
    s.recv_from(buf)
}

/// A TCP stream whose reads go through `read` (under TLS, or where a `Read` is wanted).
pub struct Waiting(pub TcpStream);

impl Read for Waiting {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        read(&self.0, buf)
    }
}

impl Write for Waiting {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.write(buf)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.0.flush()
    }
}

/// Timed waits to the millisecond while it is kept on (Windows rounds them up to about 16 ms
/// otherwise, too coarse to send media at an even pace).
#[derive(Default)]
pub struct FineClock(bool);

impl FineClock {
    pub fn keep(&mut self, on: bool) {
        if on == self.0 {
            return;
        }
        self.0 = on;
        #[cfg(windows)]
        {
            #[link(name = "winmm")]
            extern "system" {
                fn timeBeginPeriod(ms: u32) -> u32;
                fn timeEndPeriod(ms: u32) -> u32;
            }
            // SAFETY: plain calls without pointers; every begin gets its end (here or in `drop`).
            unsafe {
                if on {
                    timeBeginPeriod(1);
                } else {
                    timeEndPeriod(1);
                }
            }
        }
    }
}

impl Drop for FineClock {
    fn drop(&mut self) {
        self.keep(false);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::time::{Duration, Instant};

    /// Messages that come around the moment the reads give up: every one arrives, in order, and no
    /// read fails for another reason than the time.
    #[test]
    fn reads_that_time_out_lose_nothing() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let threads: Vec<_> = (0..8u64)
            .map(|k| {
                let mut out = TcpStream::connect(addr).unwrap();
                out.set_nodelay(true).unwrap();
                let (s, _) = listener.accept().unwrap();
                s.set_read_timeout(Some(Duration::from_millis(10))).unwrap();
                std::thread::spawn(move || {
                    let writer = std::thread::spawn(move || {
                        for i in 0..100u64 {
                            out.write_all(&i.to_be_bytes()).unwrap();
                            std::thread::sleep(Duration::from_millis(8 + (i * 7 + k) % 5));
                        }
                    });
                    let mut s = Waiting(s);
                    let (mut got, mut buf, mut timeouts) = (Vec::new(), [0u8; 256], 0);
                    let end = Instant::now() + Duration::from_secs(20);
                    loop {
                        assert!(Instant::now() < end, "the messages did not come");
                        match s.read(&mut buf) {
                            Ok(0) => break,
                            Ok(n) => got.extend_from_slice(&buf[..n]),
                            Err(e) if matches!(e.kind(), io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock) => timeouts += 1,
                            Err(e) => panic!("a read failed: {e}"),
                        }
                    }
                    writer.join().unwrap();
                    let want: Vec<u8> = (0..100u64).flat_map(|i| i.to_be_bytes()).collect();
                    assert_eq!(got, want);
                    timeouts
                })
            })
            .collect();
        let timeouts: u32 = threads.into_iter().map(|t| t.join().unwrap()).sum();
        assert!(timeouts > 0, "some reads gave up");
    }

    #[test]
    fn a_datagram_or_the_time() {
        let a = UdpSocket::bind("127.0.0.1:0").unwrap();
        let b = UdpSocket::bind("127.0.0.1:0").unwrap();
        a.set_read_timeout(Some(Duration::from_millis(20))).unwrap();
        let mut buf = [0u8; 64];
        assert!(matches!(recv_from(&a, &mut buf).unwrap_err().kind(), io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock));
        b.send_to(b"hello", a.local_addr().unwrap()).unwrap();
        a.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let (n, from) = recv_from(&a, &mut buf).unwrap();
        assert_eq!((&buf[..n], from), (&b"hello"[..], b.local_addr().unwrap()));
    }
}
