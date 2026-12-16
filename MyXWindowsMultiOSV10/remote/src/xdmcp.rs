//! XDMCP: asking a display manager on another system for its login screen. The manager then connects to
//! the X server here by itself. Nothing of this protocol is encrypted.
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

pub const PORT: u16 = 177;
const KEY_NAME: &[u8] = b"MIT-MAGIC-COOKIE-1";

#[derive(Clone, Debug, PartialEq)]
pub struct Manager {
    pub ip: IpAddr,
    pub name: String,
    pub status: String,
    /// It may say no ("too many sessions").
    pub willing: bool,
}

/// A packet being written: version 1, the kind, the length, and the data (all big-endian).
struct Out(Vec<u8>);
impl Out {
    fn new() -> Self {
        Out(vec![])
    }
    fn n8(mut self, v: u8) -> Self {
        self.0.push(v);
        self
    }
    fn n16(mut self, v: u16) -> Self {
        self.0.extend(v.to_be_bytes());
        self
    }
    fn n32(mut self, v: u32) -> Self {
        self.0.extend(v.to_be_bytes());
        self
    }
    fn text(self, v: &[u8]) -> Self {
        let mut s = self.n16(v.len() as u16);
        s.0.extend(v);
        s
    }
    fn packet(&self, kind: u16) -> Vec<u8> {
        let mut b = Out::new().n16(1).n16(kind).n16(self.0.len() as u16).0;
        b.extend(&self.0);
        b
    }
}

struct In<'a>(&'a [u8]);
impl<'a> In<'a> {
    /// The kind of a packet and its data.
    fn open(b: &'a [u8]) -> Option<(u16, In<'a>)> {
        let mut h = In(b);
        let (version, kind, len) = (h.n16()?, h.n16()?, h.n16()? as usize);
        (version == 1).then(|| h.0.get(..len).map(|d| (kind, In(d)))).flatten()
    }
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let (a, b) = (self.0.get(..n)?, self.0.get(n..)?);
        self.0 = b;
        Some(a)
    }
    fn n16(&mut self) -> Option<u16> {
        self.take(2).map(|b| u16::from_be_bytes([b[0], b[1]]))
    }
    fn n32(&mut self) -> Option<u32> {
        self.take(4).map(|b| u32::from_be_bytes(b.try_into().unwrap()))
    }
    fn text(&mut self) -> Option<&'a [u8]> {
        let n = self.n16()? as usize;
        self.take(n)
    }
    fn string(&mut self) -> Option<String> {
        self.text().map(|t| String::from_utf8_lossy(t).into_owned())
    }
}

fn socket_for(to: &IpAddr) -> std::io::Result<UdpSocket> {
    let s = UdpSocket::bind(match to {
        IpAddr::V4(_) => "0.0.0.0:0",
        IpAddr::V6(_) => "[::]:0",
    })?;
    s.set_read_timeout(Some(Duration::from_millis(200)))?;
    Ok(s)
}

/// The next packet that arrives in time; an unreachable port (Windows reports it here) is like silence.
fn hear(s: &UdpSocket, buf: &mut [u8; 4096]) -> Option<(usize, SocketAddr)> {
    s.recv_from(buf).ok()
}

/// Asks everyone on these networks (broadcast addresses) and these systems for a login screen.
pub fn find(to: &[SocketAddr], wait: Duration, stop: &AtomicBool) -> Vec<Manager> {
    let mut all: Vec<Manager> = vec![];
    let Ok(s) = socket_for(&Ipv4Addr::UNSPECIFIED.into()) else { return all };
    let _ = s.set_broadcast(true);
    let (begun, mut asked) = (Instant::now(), 0);
    let mut buf = [0; 4096];
    while begun.elapsed() < wait && !stop.load(Ordering::Relaxed) {
        // Asked twice: a packet may be lost.
        if asked == 0 || (asked == 1 && begun.elapsed() > wait / 3) {
            asked += 1;
            for a in to.iter().filter(|a| a.is_ipv4()) {
                let one = matches!(a.ip(), IpAddr::V4(ip) if !ip.is_broadcast() && ip.octets()[3] != 255);
                let _ = s.send_to(&Out::new().n8(0).packet(if one { 2 } else { 1 }), a);
            }
        }
        let Some((n, from)) = hear(&s, &mut buf) else { continue };
        let made = In::open(&buf[..n]).and_then(|(kind, mut d)| {
            let willing = kind == 5;
            if willing {
                d.text()?;
            } else if kind != 6 {
                return None;
            }
            Some(Manager { ip: from.ip(), name: d.string()?, status: d.string()?, willing })
        });
        if let Some(m) = made.filter(|m| !all.iter().any(|a| a.ip == m.ip)) {
            all.push(m);
        }
    }
    all.sort_by_key(|m| m.ip);
    all
}

/// The networks of this computer as broadcast addresses.
pub fn broadcasts() -> Vec<SocketAddr> {
    crate::find::networks().iter().map(|n| SocketAddr::new(Ipv4Addr::from(u32::from(n.address) | (u32::MAX >> n.prefix)).into(), PORT)).collect()
}

#[derive(Debug, PartialEq)]
pub enum Trouble {
    /// No answer.
    Silent,
    Declined(String),
    Network(String),
    Stopped,
}

/// An accepted request: the manager connects as soon as it is told to (`manage`).
pub struct Accepted {
    sock: UdpSocket,
    session: u32,
    display: u16,
    /// The key the manager will show.
    pub key: Option<Vec<u8>>,
}

/// Asks the manager at `to` for a session on this computer's display.
pub fn request(to: SocketAddr, display: u16, stop: &AtomicBool) -> Result<Accepted, Trouble> {
    let net = |e: std::io::Error| Trouble::Network(e.to_string());
    let sock = socket_for(&to.ip()).map_err(net)?;
    sock.connect(to).map_err(net)?;
    let mut buf = [0; 4096];
    // Repeats `ask` until `f` takes an answer.
    let mut talk = |ask: Vec<u8>, f: &mut dyn FnMut(u16, In) -> Option<Result<(), Trouble>>| -> Result<(), Trouble> {
        for wait in [1, 2, 4] {
            let _ = sock.send(&ask);
            let sent = Instant::now();
            while sent.elapsed() < Duration::from_secs(wait) {
                if stop.load(Ordering::Relaxed) {
                    return Err(Trouble::Stopped);
                }
                if let Ok(n) = sock.recv(&mut buf) {
                    if let Some(r) = In::open(&buf[..n]).and_then(|(k, d)| f(k, d)) {
                        return r;
                    }
                }
            }
        }
        Err(Trouble::Silent)
    };
    talk(Out::new().n8(0).packet(2), &mut |kind, mut d| match kind {
        5 => Some(Ok(())),
        6 => Some(Err(Trouble::Declined(d.text().and_then(|_| d.string()).unwrap_or_default()))),
        _ => None,
    })?;
    let here = match sock.local_addr().map_err(net)?.ip() {
        IpAddr::V4(a) => (0u16, a.octets().to_vec()),
        IpAddr::V6(a) => (6, a.octets().to_vec()),
    };
    let ask = Out::new().n16(display).n8(1).n16(here.0).n8(1).text(&here.1).text(b"").text(b"").n8(1).text(KEY_NAME).text(b"").packet(7);
    let mut got = None;
    talk(ask, &mut |kind, mut d| match kind {
        8 => {
            let session = d.n32()?;
            d.text()?;
            d.text()?;
            let (name, key) = (d.text()?, d.text()?);
            got = Some((session, (name == KEY_NAME && !key.is_empty()).then(|| key.to_vec())));
            Some(Ok(()))
        }
        9 => Some(Err(Trouble::Declined(d.string().unwrap_or_default()))),
        _ => None,
    })?;
    let (session, key) = got.ok_or(Trouble::Silent)?;
    Ok(Accepted { sock, session, display, key })
}

impl Accepted {
    /// Tells the manager to come, and watches that it is still there. Returns when `programs` (how many are
    /// connected now) has fallen to none for a while, when the manager is gone, or when stopped.
    pub fn manage(self, programs: impl Fn() -> usize, stop: &AtomicBool) -> Result<(), Trouble> {
        const CLASS: &[u8] = b"MIT-unspecified";
        let come = Out::new().n32(self.session).n16(self.display).text(CLASS).packet(10);
        let alive = Out::new().n16(self.display).n32(self.session).packet(13);
        let mut buf = [0; 4096];
        let (begun, mut sent, mut tries) = (Instant::now(), None::<Instant>, 0);
        let mut seen: Option<Instant> = None;
        let (mut asked, mut answered) = (Instant::now(), Instant::now());
        loop {
            if stop.load(Ordering::Relaxed) {
                return Err(Trouble::Stopped);
            }
            if let Ok(n) = self.sock.recv(&mut buf) {
                match In::open(&buf[..n]) {
                    Some((11, _)) => return Err(Trouble::Declined(String::new())),
                    Some((12, mut d)) => return Err(Trouble::Declined(d.n32().and_then(|_| d.string()).unwrap_or_default())),
                    Some((14, d)) => {
                        answered = Instant::now();
                        if d.0.first() == Some(&0) {
                            return Ok(());
                        }
                    }
                    _ => {}
                }
            }
            if programs() > 0 {
                seen = Some(Instant::now());
            }
            match seen {
                None => {
                    if begun.elapsed() > Duration::from_secs(60) {
                        return Err(Trouble::Silent);
                    }
                    if tries < 5 && sent.is_none_or(|t| t.elapsed() > Duration::from_secs(2 << tries)) {
                        (sent, tries) = (Some(Instant::now()), tries + 1);
                        let _ = self.sock.send(&come);
                    }
                }
                // Between the login screen and the desktop there may be nobody for a moment.
                Some(t) if t.elapsed() > Duration::from_secs(8) => return Ok(()),
                Some(_) => {
                    let quiet = answered.max(begun).elapsed();
                    if quiet > Duration::from_secs(60) && asked.elapsed() > Duration::from_secs(10) {
                        // Display managers that do not answer this are left alone: the programs tell when it is over.
                        asked = Instant::now();
                        let _ = self.sock.send(&alive);
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Arc;

    /// A display manager on the loopback: takes everybody, or nobody.
    fn manager(takes: bool) -> (SocketAddr, Arc<AtomicUsize>) {
        let s = UdpSocket::bind("127.0.0.1:0").unwrap();
        let at = s.local_addr().unwrap();
        let came = Arc::new(AtomicUsize::new(0));
        let programs = came.clone();
        std::thread::spawn(move || {
            let mut b = [0; 4096];
            while let Ok((n, from)) = s.recv_from(&mut b) {
                let (kind, mut d) = In::open(&b[..n]).unwrap();
                let answer = match kind {
                    1 | 2 => Out::new().text(b"").text(b"far").text(b"2 users").packet(5),
                    7 if takes => {
                        assert_eq!((d.n16(), d.take(1), d.n16(), d.take(1), d.text()), (Some(7), Some(&[1u8][..]), Some(0), Some(&[1u8][..]), Some(&[127u8, 0, 0, 1][..])));
                        Out::new().n32(99).text(b"").text(b"").text(KEY_NAME).text(&[5; 16]).packet(8)
                    }
                    7 => Out::new().text(b"full").text(b"").text(b"").packet(9),
                    10 => {
                        assert_eq!((d.n32(), d.n16()), (Some(99), Some(7)));
                        programs.store(1, Ordering::Relaxed);
                        continue;
                    }
                    13 => Out::new().n8(1).n32(99).packet(14),
                    _ => continue,
                };
                s.send_to(&answer, from).unwrap();
            }
        });
        (at, came)
    }

    #[test]
    fn a_session_begins_and_ends() {
        let (at, came) = manager(true);
        let go = AtomicBool::new(false);
        let found = find(&[at], Duration::from_millis(400), &go);
        assert_eq!(found, [Manager { ip: at.ip(), name: "far".into(), status: "2 users".into(), willing: true }]);
        let a = request(at, 7, &go).ok().unwrap();
        assert_eq!(a.key.as_deref(), Some(&[5u8; 16][..]));
        let stop = Arc::new(AtomicBool::new(false));
        let (c, s) = (came.clone(), stop.clone());
        let t = std::thread::spawn(move || a.manage(|| c.load(Ordering::Relaxed), &s));
        let begun = Instant::now();
        while came.load(Ordering::Relaxed) == 0 {
            assert!(begun.elapsed() < Duration::from_secs(5));
            std::thread::sleep(Duration::from_millis(5));
        }
        stop.store(true, Ordering::Relaxed);
        assert_eq!(t.join().unwrap(), Err(Trouble::Stopped));
    }

    #[test]
    fn a_manager_may_say_no() {
        let (at, _) = manager(false);
        assert_eq!(request(at, 7, &AtomicBool::new(false)).err(), Some(Trouble::Declined("full".into())));
    }
}
