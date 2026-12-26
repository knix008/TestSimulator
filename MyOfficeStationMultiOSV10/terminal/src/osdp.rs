//! OSDP v2 (IEC 60839-11-5): the controller's side, which asks the readers on a line one after the
//! other, and a reader made of software. Lines are reached by TCP, as RS-485 converters offer them.
//! With a key everything goes through the Secure Channel: AES-128, a MAC on every message.
//! Written from the published format; tried with the reader below, not yet with one of metal.
use crate::device::Device;
use crate::wiegand;
use aes::cipher::{generic_array::GenericArray, BlockDecrypt, BlockEncrypt, KeyInit};
use aes::Aes128;
use std::collections::VecDeque;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

type Key = [u8; 16];
const SOM: u8 = 0x53;
/// The key every reader has until it gets its own.
pub const DEFAULT_KEY: Key = *b"0123456789:;<=>?";
mod cmd { pub const POLL: u8 = 0x60; pub const ID: u8 = 0x61; pub const OUT: u8 = 0x68; pub const LED: u8 = 0x69; pub const BUZ: u8 = 0x6a; pub const CHLNG: u8 = 0x76; pub const SCRYPT: u8 = 0x77; }
mod reply { pub const ACK: u8 = 0x40; pub const NAK: u8 = 0x41; pub const PDID: u8 = 0x45; pub const RAW: u8 = 0x50; pub const CCRYPT: u8 = 0x76; pub const RMAC: u8 = 0x78; }

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }

pub fn crc(b: &[u8]) -> u16 {
    b.iter().fold(0x1d0f, |mut c: u16, x| { c ^= u16::from(*x) << 8; for _ in 0..8 { c = if c & 0x8000 != 0 { c << 1 ^ 0x1021 } else { c << 1 } } c })
}
fn one(key: &Key, b: &Key) -> Key { let mut g = GenericArray::from(*b); Aes128::new(&GenericArray::from(*key)).encrypt_block(&mut g); g.into() }
fn cbc(key: &Key, mut iv: Key, b: &mut [u8]) -> Key {
    let c = Aes128::new(&GenericArray::from(*key));
    for p in b.chunks_exact_mut(16) { for (x, v) in p.iter_mut().zip(iv) { *x ^= v } c.encrypt_block(GenericArray::from_mut_slice(p)); iv.copy_from_slice(p); }
    iv
}
fn cbc_back(key: &Key, mut iv: Key, b: &mut [u8]) {
    let c = Aes128::new(&GenericArray::from(*key));
    for p in b.chunks_exact_mut(16) { let was: Key = (&*p).try_into().unwrap(); c.decrypt_block(GenericArray::from_mut_slice(p)); for (x, v) in p.iter_mut().zip(iv) { *x ^= v } iv = was; }
}
fn same(a: &[u8], b: &[u8]) -> bool { a.len() == b.len() && a.iter().zip(b).fold(0, |n, (x, y)| n | (x ^ y)) == 0 }
fn both(a: &[u8; 8], b: &[u8; 8]) -> Key { let mut k = [0; 16]; k[..8].copy_from_slice(a); k[8..].copy_from_slice(b); k }

/// The keys of one conversation, and the two chains of MACs.
#[derive(Clone)]
struct Channel { enc: Key, mac1: Key, mac2: Key, command: Key, answer: Key }
impl Channel {
    fn new(key: &Key, a: &[u8; 8]) -> Channel {
        let k = |x: u8| { let mut b = [0; 16]; b[0] = 1; b[1] = x; b[2..8].copy_from_slice(&a[..6]); one(key, &b) };
        Channel { enc: k(0x82), mac1: k(1), mac2: k(2), command: [0; 16], answer: [0; 16] }
    }
    fn reader_proof(&self, a: &[u8; 8], b: &[u8; 8]) -> Key { let mut x = both(a, b); cbc(&self.enc, [0; 16], &mut x) }
    fn panel_proof(&self, a: &[u8; 8], b: &[u8; 8]) -> Key { let mut x = both(b, a); cbc(&self.enc, [0; 16], &mut x) }
    fn first_mac(&self, proof: &Key) -> Key { one(&self.mac2, &one(&self.mac1, proof)) }
    fn mac(&mut self, is_command: bool, m: &[u8]) -> [u8; 4] {
        let mut b = m.to_vec();
        if b.len() % 16 != 0 { b.push(0x80); b.resize(b.len().div_ceil(16) * 16, 0) }
        let last = b.len() - 16;
        let iv = cbc(&self.mac1, if is_command { self.answer } else { self.command }, &mut b[..last]);
        let r = cbc(&self.mac2, iv, &mut b[last..]);
        *(if is_command { &mut self.command } else { &mut self.answer }) = r;
        r[..4].try_into().unwrap()
    }
    fn iv(&self, is_command: bool) -> Key { (if is_command { self.answer } else { self.command }).map(|x| !x) }
    fn hide(&self, is_command: bool, d: &[u8]) -> Vec<u8> { let mut b = d.to_vec(); b.push(0x80); b.resize(b.len().div_ceil(16) * 16, 0); cbc(&self.enc, self.iv(is_command), &mut b); b }
    fn show(&self, is_command: bool, d: &[u8]) -> Option<Vec<u8>> {
        if d.is_empty() || d.len() % 16 != 0 { return None }
        let mut b = d.to_vec();
        cbc_back(&self.enc, self.iv(is_command), &mut b);
        while b.last() == Some(&0) { b.pop(); }
        (b.pop() == Some(0x80)).then_some(b)
    }
}

/// One message without its frame.
#[derive(Debug, PartialEq, Clone)]
struct Message { address: u8, turn: u8, security: Vec<u8>, code: u8, data: Vec<u8> }

fn write_to(m: &Message, is_command: bool, channel: Option<&mut Channel>) -> Vec<u8> {
    let mut security = m.security.clone();
    let mut data = m.data.clone();
    if let Some(c) = &channel {
        security = vec![if is_command { 0x15 } else { 0x16 } + if data.is_empty() { 0 } else { 2 }];
        if !data.is_empty() { data = c.hide(is_command, &data) }
    }
    let mut b = vec![SOM, m.address & 0x7f | if is_command { 0 } else { 0x80 }, 0, 0, m.turn | 4 | if security.is_empty() { 0 } else { 8 }];
    if !security.is_empty() { b.push(security.len() as u8 + 1); b.extend(&security) }
    b.push(m.code);
    b.extend(&data);
    let size = (b.len() + 2 + if channel.is_some() { 4 } else { 0 }) as u16;
    b[2..4].copy_from_slice(&size.to_le_bytes());
    if let Some(c) = channel { let t = c.mac(is_command, &b); b.extend(t) }
    b.extend(crc(&b).to_le_bytes());
    b
}
/// Takes a message apart; none when anything about it is wrong. With a channel nothing in clear counts.
fn read_from(b: &[u8], is_command: bool, channel: Option<&mut Channel>) -> Option<Message> {
    let size = b.len();
    if size < 8 || b[0] != SOM || b[4] & 4 == 0 || u16::from_le_bytes([b[size - 2], b[size - 1]]) != crc(&b[..size - 2]) || (b[1] & 0x80 == 0) != is_command { return None }
    let (mut at, mut end, mut security) = (5, size - 2, vec![]);
    if b[4] & 8 != 0 { let n = b[5] as usize; security = b.get(6..5 + n)?.to_vec(); at += n }
    let mut plain = None;
    if let Some(c) = channel {
        let kind = *security.first()?;
        if !(0x15..=0x18).contains(&kind) || end < at + 5 || (kind & 1 == 1) != is_command { return None }
        end -= 4;
        // Tried on a copy: a forged message must not move the chain.
        let mut next = c.clone();
        if !same(&next.mac(is_command, &b[..end]), &b[end..end + 4]) { return None }
        if kind >= 0x17 { plain = Some(c.show(is_command, &b[at + 1..end])?) }
        *c = next;
    }
    Some(Message { address: b[1] & 0x7f, turn: b[4] & 3, security, code: *b.get(at)?, data: match plain { Some(p) => p, None => b.get(at + 1..end)?.to_vec() } })
}
/// The next whole message on the line.
fn receive(s: &mut TcpStream) -> std::io::Result<Vec<u8>> {
    let mut b = [0u8; 1];
    loop { s.read_exact(&mut b)?; if b[0] == SOM { break } }
    let mut m = vec![SOM, 0, 0, 0];
    s.read_exact(&mut m[1..4])?;
    let size = u16::from_le_bytes([m[2], m[3]]) as usize;
    if !(8..=1440).contains(&size) { return Err(std::io::ErrorKind::InvalidData.into()) }
    m.resize(size, 0);
    s.read_exact(&mut m[4..])?;
    Ok(m)
}

// ───────────── the controller

/// Where a reader is: the line, its address there, its key, and the door it serves.
#[derive(Clone, Debug)]
pub struct Place { pub line: String, pub address: u8, pub key: Option<Key>, pub door: u32 }
impl Place {
    /// "host:port", "host:port/address" or "host:port/address/key" (32 hexadecimal digits, or "default").
    pub fn parse(text: &str, door: u32) -> Result<Place, String> {
        let mut p = text.trim().splitn(3, '/');
        let line = p.next().unwrap_or("").to_string();
        if line.rsplit_once(':').is_none_or(|(h, n)| h.is_empty() || n.parse::<u16>().is_err()) { return Err(format!("{text}: host:port is missing")) }
        let address = p.next().map_or(Ok(0), str::parse::<u8>).ok().filter(|a| *a < 0x7f).ok_or("a reader's address is 0 to 126")?;
        let key = match p.next() {
            None => None,
            Some("default") => Some(DEFAULT_KEY),
            Some(k) => Some((0..16).map(|i| k.get(i * 2..i * 2 + 2).filter(|_| k.len() == 32).and_then(|h| u8::from_str_radix(h, 16).ok())).collect::<Option<Vec<u8>>>().and_then(|v| v.try_into().ok()).ok_or("a key has 32 hexadecimal digits")?),
        };
        Ok(Place { line, address, key, door })
    }
}
struct Talk { place: Place, turn: u8, channel: Option<Channel>, open: Option<bool> }
impl Talk {
    /// Asks once; an error means that the reader is to be begun with anew.
    fn ask(&mut self, s: &mut TcpStream, code: u8, data: &[u8], security: &[u8]) -> Result<Message, String> {
        let m = Message { address: self.place.address, turn: self.turn, security: security.to_vec(), code, data: data.to_vec() };
        s.write_all(&[0xff]).and_then(|()| s.write_all(&write_to(&m, true, self.channel.as_mut()))).map_err(|e| format!("line: {e}"))?;
        let b = receive(s).map_err(|e| format!("line: {e}"))?;
        let r = read_from(&b, false, self.channel.as_mut()).filter(|r| r.address == m.address && r.turn == m.turn).ok_or("an answer that does not fit")?;
        self.turn = self.turn % 3 + 1;
        if r.code == reply::NAK { return Err(format!("refused ({})", r.data.first().unwrap_or(&0))) }
        Ok(r)
    }
    fn begin(&mut self, s: &mut TcpStream) -> Result<(), String> {
        self.turn = 0; self.channel = None; self.open = None;
        self.ask(s, cmd::ID, &[0], &[])?;
        let Some(key) = self.place.key else { return Ok(()) };
        let own = u8::from(key != DEFAULT_KEY);
        let a = net::random::<8>();
        let r = self.ask(s, cmd::CHLNG, &a, &[0x11, own])?;
        let b: [u8; 8] = r.data.get(8..16).and_then(|b| b.try_into().ok()).ok_or("short answer")?;
        let mut c = Channel::new(&key, &a);
        if r.code != reply::CCRYPT || !same(&r.data[16..], &c.reader_proof(&a, &b)) { return Err("the reader has another key".into()) }
        let proof = c.panel_proof(&a, &b);
        let r = self.ask(s, cmd::SCRYPT, &proof, &[0x13, own])?;
        c.answer = c.first_mac(&proof);
        if r.code != reply::RMAC || !same(&r.data, &c.answer) { return Err("the reader has another key".into()) }
        self.channel = Some(c);
        Ok(())
    }
}

/// A controller: its readers show cards, `Device` decides and reports. A door's lock hangs on the
/// first output of its reader.
pub struct Panel { stop: Arc<AtomicBool>, troubles: Arc<Mutex<Vec<(u32, String)>>>, last: Arc<Mutex<VecDeque<(u32, u32)>>> }
impl Panel {
    pub fn start(device: Arc<Device>, places: Vec<Place>) -> Panel {
        let p = Panel { stop: Arc::default(), troubles: Arc::new(Mutex::new(places.iter().map(|p| (p.door, "not connected yet".to_string())).collect())), last: Arc::default() };
        let mut lines: Vec<Vec<Place>> = vec![];
        for x in places { match lines.iter_mut().find(|l| l[0].line == x.line) { Some(l) => l.push(x), None => lines.push(vec![x]) } }
        for l in lines {
            let (stop, troubles, last, device) = (p.stop.clone(), p.troubles.clone(), p.last.clone(), device.clone());
            std::thread::spawn(move || {
                let mut talks: Vec<Talk> = l.into_iter().map(|place| Talk { place, turn: 0, channel: None, open: None }).collect();
                while !stop.load(Ordering::SeqCst) {
                    let tell = |door: u32, why: &str| { for t in lock(&troubles).iter_mut().filter(|t| t.0 == door) { t.1 = why.into() } };
                    if let Err(e) = follow(&mut talks, &stop, &device, &tell, &last) { for t in &talks { tell(t.place.door, &e) } }
                    std::thread::sleep(Duration::from_millis(400));
                }
            });
        }
        p
    }
    pub fn end(&self) { self.stop.store(true, Ordering::SeqCst) }
    /// Doors whose readers do not answer, and why.
    pub fn troubles(&self) -> Vec<(u32, String)> { lock(&self.troubles).iter().filter(|t| !t.1.is_empty()).cloned().collect() }
    /// What became of the next card at a door.
    pub fn next(&self, door: u32, wait: Duration) -> Option<u32> {
        let end = Instant::now() + wait;
        loop {
            { let mut l = lock(&self.last); if let Some(i) = l.iter().position(|x| x.0 == door) { return l.remove(i).map(|x| x.1) } }
            if Instant::now() > end { return None }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}
impl Drop for Panel { fn drop(&mut self) { self.end() } }

fn follow(talks: &mut [Talk], stop: &AtomicBool, device: &Arc<Device>, tell: &dyn Fn(u32, &str), last: &Mutex<VecDeque<(u32, u32)>>) -> Result<(), String> {
    use std::net::ToSocketAddrs;
    let at = talks[0].place.line.to_socket_addrs().map_err(|e| e.to_string())?.next().ok_or("no such address")?;
    let mut s = TcpStream::connect_timeout(&at, Duration::from_secs(3)).map_err(|e| e.to_string())?;
    let _ = s.set_nodelay(true);
    let _ = s.set_read_timeout(Some(Duration::from_millis(800)));
    let mut ready = vec![false; talks.len()];
    let mut later = vec![Instant::now(); talks.len()];
    while !stop.load(Ordering::SeqCst) {
        for (i, t) in talks.iter_mut().enumerate() {
            if !ready[i] {
                if Instant::now() < later[i] { continue }
                match t.begin(&mut s) {
                    Ok(()) => { ready[i] = true; tell(t.place.door, "") }
                    Err(e) => { tell(t.place.door, &e); later[i] = Instant::now() + Duration::from_secs(2); if e.starts_with("line: ") && !e.contains("timed out") && !e.contains("os error 10060") && !e.contains("os error 11") { return Err(e) } continue }
                }
            }
            let mut round = || -> Result<(), String> {
                let door = t.place.door;
                // The lock follows the device: also what the server opens, and what stays open.
                let open = device.is_open(door);
                if t.open != Some(open) { t.ask(&mut s, cmd::OUT, &[0, if open { 2 } else { 1 }, 0, 0], &[])?; t.open = Some(open) }
                let r = t.ask(&mut s, cmd::POLL, &[], &[])?;
                if r.code == reply::RAW {
                    let count = r.data.get(2..4).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]) as usize);
                    let number = r.data.get(4..).and_then(|b| wiegand::unpack(b, count)).and_then(|b| wiegand::decode(&b));
                    let event = device.card(&number.map_or(String::new(), |n| n.to_string()), door);
                    // Green or red for two seconds, one tone or three.
                    let (colour, tones) = if event == 0 { (2, 1) } else { (1, 3) };
                    t.ask(&mut s, cmd::LED, &[0, 0, 2, 5, 0, colour, 0, 20, 0, 0, 0, 0, 0, 0], &[])?;
                    t.ask(&mut s, cmd::BUZ, &[0, 2, 1, 1, tones], &[])?;
                    let mut l = lock(last);
                    l.push_back((door, event));
                    if l.len() > 16 { l.pop_front(); }
                }
                Ok(())
            };
            if let Err(e) = round() { ready[i] = false; tell(t.place.door, &e) }
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    Ok(())
}

// ───────────── a reader made of software

/// Speaks the reader's side over TCP. `present` holds a card before it.
pub struct Reader { pub port: u16, cards: Arc<Mutex<VecDeque<Vec<bool>>>>, face: Arc<Mutex<Face>>, stop: Arc<AtomicBool> }
/// What one would see and hear.
#[derive(Clone, Default, Debug, PartialEq)]
pub struct Face { pub colour: u8, pub tones: u8, pub relay: bool, pub secure: bool }
impl Reader {
    pub fn start(address: u8, key: Option<Key>) -> std::io::Result<Reader> {
        let l = TcpListener::bind(("127.0.0.1", 0))?;
        let r = Reader { port: l.local_addr()?.port(), cards: Arc::default(), face: Arc::default(), stop: Arc::default() };
        let (cards, face, stop) = (r.cards.clone(), r.face.clone(), r.stop.clone());
        std::thread::spawn(move || for s in l.incoming() {
            if stop.load(Ordering::SeqCst) { break }
            if let Ok(s) = s { let _ = s.set_nodelay(true); let _ = serve(s, address, key, &cards, &face, &stop); }
        });
        Ok(r)
    }
    pub fn present(&self, bits: Vec<bool>) { lock(&self.cards).push_back(bits) }
    pub fn face(&self) -> Face { lock(&self.face).clone() }
}
impl Drop for Reader { fn drop(&mut self) { self.stop.store(true, Ordering::SeqCst); let _ = TcpStream::connect(("127.0.0.1", self.port)); } }

fn serve(mut s: TcpStream, address: u8, key: Option<Key>, cards: &Mutex<VecDeque<Vec<bool>>>, face: &Mutex<Face>, stop: &AtomicBool) -> std::io::Result<()> {
    s.set_read_timeout(Some(Duration::from_secs(8)))?;
    let (mut channel, mut waiting): (Option<Channel>, Option<(Channel, Key)>) = (None, None);
    while !stop.load(Ordering::SeqCst) {
        let b = receive(&mut s)?;
        // A beginning is in clear, whatever was before.
        if b[4] & 3 == 0 { channel = None; lock(face).secure = false }
        let Some(m) = read_from(&b, true, channel.as_mut()) else { continue };
        if m.address != address { continue }
        let mut security = vec![];
        let mut started = None;
        let (code, data) = match m.code {
            cmd::ID => (reply::PDID, vec![0, 0, 0, 1, 1, 1, 0, 0, 0, 1, 0, 0]),
            cmd::CHLNG if m.data.len() == 8 => match key {
                None => (reply::NAK, vec![5]),
                Some(k) => {
                    let (a, b): ([u8; 8], _) = (m.data[..].try_into().unwrap(), net::random::<8>());
                    let c = Channel::new(&k, &a);
                    let mut d = vec![0, 0, 0, 1, 1, 0, 0, 0];
                    d.extend(b);
                    d.extend(c.reader_proof(&a, &b));
                    waiting = Some((c.clone(), c.panel_proof(&a, &b)));
                    security = vec![0x12, u8::from(k != DEFAULT_KEY)];
                    (reply::CCRYPT, d)
                }
            },
            cmd::SCRYPT => match waiting.take() {
                Some((mut c, proof)) if same(&m.data, &proof) => { c.answer = c.first_mac(&proof); let d = c.answer.to_vec(); started = Some(c); security = vec![0x14, 1]; (reply::RMAC, d) }
                _ => (reply::NAK, vec![6]),
            },
            // With a key nothing else is done in clear.
            _ if key.is_some() && channel.is_none() => (reply::NAK, vec![5]),
            cmd::POLL => match lock(cards).pop_front() {
                Some(c) => { let mut d = vec![0, 1]; d.extend((c.len() as u16).to_le_bytes()); d.extend(wiegand::pack(&c)); (reply::RAW, d) }
                None => (reply::ACK, vec![]),
            },
            cmd::LED => { if let Some(c) = m.data.get(5) { lock(face).colour = *c } (reply::ACK, vec![]) }
            cmd::BUZ => { if let Some(c) = m.data.get(4) { lock(face).tones = *c } (reply::ACK, vec![]) }
            cmd::OUT => { if let Some(c) = m.data.get(1) { lock(face).relay = *c == 2 } (reply::ACK, vec![]) }
            _ => (reply::NAK, vec![3]),
        };
        s.write_all(&write_to(&Message { address, turn: m.turn, security, code, data }, false, channel.as_mut()))?;
        if let Some(c) = started { channel = Some(c); lock(face).secure = true }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::device::Keep;
    use crate::words;

    #[test]
    fn a_message_as_it_is_published() {
        // A poll for reader 0, turn 0, with its CRC.
        let m = Message { address: 0, turn: 0, security: vec![], code: cmd::POLL, data: vec![] };
        let b = write_to(&m, true, None);
        assert_eq!(b[..6], [0x53, 0, 8, 0, 4, 0x60]);
        assert_eq!(u16::from_le_bytes([b[6], b[7]]), crc(&b[..6]));
        assert_eq!(read_from(&b, true, None), Some(m));
        // The check value of this CRC for "123456789".
        assert_eq!(crc(b"123456789"), 0xe5cc);
    }
    #[test]
    fn the_channel_hides_and_notices() {
        let (a, b) = ([1u8; 8], [2u8; 8]);
        let mut panel = Channel::new(&DEFAULT_KEY, &a);
        panel.answer = panel.first_mac(&panel.panel_proof(&a, &b));
        let mut reader = panel.clone();
        let m = Message { address: 3, turn: 1, security: vec![], code: cmd::LED, data: b"open sesame".to_vec() };
        let wire = write_to(&m, true, Some(&mut panel));
        assert!(!wire.windows(4).any(|w| w == b"open"));
        // Changed on the way, with a right CRC: refused, and the talk goes on.
        let mut bad = wire.clone(); let n = bad.len(); bad[9] ^= 1; let c = crc(&bad[..n - 2]).to_le_bytes(); bad[n - 2..].copy_from_slice(&c);
        assert_eq!(read_from(&bad, true, Some(&mut reader)), None);
        assert_eq!(read_from(&wire, true, Some(&mut reader)).unwrap().data, m.data);
        // Played again after the answer to it: refused.
        let ack = Message { address: 3, turn: 1, security: vec![], code: reply::ACK, data: vec![] };
        let wire_back = write_to(&ack, false, Some(&mut reader));
        assert!(read_from(&wire_back, false, Some(&mut panel)).is_some());
        assert_eq!(read_from(&wire, true, Some(&mut reader)), None);
    }

    fn until(what: &str, f: impl Fn() -> bool) { let end = Instant::now() + Duration::from_secs(15); while !f() { assert!(Instant::now() < end, "waited in vain: {what}"); std::thread::sleep(Duration::from_millis(20)) } }

    #[test]
    fn a_card_opens_a_door() {
        for key in [None, Some(DEFAULT_KEY), Some([7u8; 16])] {
            let r = Reader::start(5, key).unwrap();
            let d = Device::new("C1", "Controller", None, 1, Keep::default());
            d.memory().users.insert("7".into(), words::fields("pin=7\tcardno=700100", '\t'));
            d.memory().own.insert("7".into());
            let p = Panel::start(d.clone(), vec![Place { line: format!("127.0.0.1:{}", r.port), address: 5, key, door: 1 }]);
            until("the reader", || p.troubles().is_empty());
            assert_eq!(r.face().secure, key.is_some());
            r.present(wiegand::encode(26, 700_100).unwrap());
            assert_eq!(p.next(1, Duration::from_secs(5)), Some(0), "{:?} {key:?}", p.troubles());
            until("the lock", || r.face().relay && r.face().colour == 2);
            r.present(wiegand::encode(26, 700_101).unwrap());
            assert_eq!(p.next(1, Duration::from_secs(5)), Some(27));
            assert_eq!((r.face().colour, r.face().tones), (1, 3));
            until("shut again", || !r.face().relay);
        }
    }
    #[test]
    fn another_key_is_noticed() {
        let r = Reader::start(0, Some([1; 16])).unwrap();
        let d = Device::new("C1", "Controller", None, 1, Keep::default());
        let p = Panel::start(d, vec![Place { line: format!("127.0.0.1:{}", r.port), address: 0, key: Some([2; 16]), door: 1 }]);
        until("the trouble", || p.troubles().iter().any(|t| t.1.contains("another key")));
    }
    #[test]
    fn places() {
        let p = Place::parse("10.0.0.5:4001/3/000102030405060708090a0b0c0d0e0f", 2).unwrap();
        assert_eq!((p.line.as_str(), p.address, p.key.unwrap()[15], p.door), ("10.0.0.5:4001", 3, 15, 2));
        for bad in ["", "x", "a:1/127", "a:1/1/12", "a:1/0/zz"] { assert!(Place::parse(bad, 1).is_err(), "{bad}") }
    }
}
