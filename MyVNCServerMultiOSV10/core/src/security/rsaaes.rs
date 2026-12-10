//! RSA-AES security (types 5, 6, 129, 130): both sides swap RSA public keys and encrypted randoms,
//! derive AES keys from them, prove they saw the same keys, then the client sends its credentials
//! inside AES-EAX messages. Types 5 and 129 keep the whole session encrypted.

use crate::transport::{is_timeout, Conn, Stream};
use aes::{Aes128, Aes256};
use eax::aead::{AeadInPlace, KeyInit};
use eax::Eax;
use rsa::traits::PublicKeyParts;
use rsa::{BigUint, Pkcs1v15Encrypt, RsaPrivateKey, RsaPublicKey};
use sha1::Sha1;
use sha2::{Digest, Sha256};
use std::io::{self, ErrorKind, Read, Write};
use std::time::Duration;

const T: Duration = Duration::from_secs(30);
const MAX_MESSAGE: usize = 8192;
pub const SUBTYPE_USER_PASS: u8 = 1;
pub const SUBTYPE_PASS: u8 = 2;

enum Cipher {
    A128(Box<Eax<Aes128>>),
    A256(Box<Eax<Aes256>>),
}

/// One direction of the encrypted channel: the cipher and its 128-bit little-endian message counter.
pub struct Direction {
    cipher: Cipher,
    counter: [u8; 16],
}

impl Direction {
    fn new(key: &[u8]) -> Direction {
        let cipher = if key.len() == 16 { Cipher::A128(Box::new(Eax::<Aes128>::new_from_slice(key).expect("key"))) } else { Cipher::A256(Box::new(Eax::<Aes256>::new_from_slice(key).expect("key"))) };
        Direction { cipher, counter: [0; 16] }
    }
    fn step(&mut self) {
        for b in self.counter.iter_mut() {
            *b = b.wrapping_add(1);
            if *b != 0 {
                break;
            }
        }
    }
    /// One message: 2-byte length, the encrypted data, 16-byte tag.
    pub fn seal(&mut self, data: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(data.len() + 32);
        for chunk in data.chunks(MAX_MESSAGE) {
            let header = (chunk.len() as u16).to_be_bytes();
            let mut buf = chunk.to_vec();
            let nonce = eax::aead::generic_array::GenericArray::from_slice(&self.counter);
            let tag = match &self.cipher {
                Cipher::A128(c) => c.encrypt_in_place_detached(nonce, &header, &mut buf),
                Cipher::A256(c) => c.encrypt_in_place_detached(nonce, &header, &mut buf),
            }
            .expect("encrypt");
            out.extend_from_slice(&header);
            out.extend_from_slice(&buf);
            out.extend_from_slice(&tag);
            self.step();
        }
        out
    }
    /// Opens one message from `raw` when it is complete: Some((plain, bytes used)).
    pub fn open(&mut self, raw: &[u8]) -> io::Result<Option<(Vec<u8>, usize)>> {
        if raw.len() < 2 {
            return Ok(None);
        }
        let len = u16::from_be_bytes([raw[0], raw[1]]) as usize;
        if raw.len() < 2 + len + 16 {
            return Ok(None);
        }
        let header = [raw[0], raw[1]];
        let mut buf = raw[2..2 + len].to_vec();
        let tag = eax::aead::generic_array::GenericArray::from_slice(&raw[2 + len..2 + len + 16]);
        let nonce = eax::aead::generic_array::GenericArray::from_slice(&self.counter);
        let ok = match &self.cipher {
            Cipher::A128(c) => c.decrypt_in_place_detached(nonce, &header, &mut buf, tag),
            Cipher::A256(c) => c.decrypt_in_place_detached(nonce, &header, &mut buf, tag),
        };
        ok.map_err(|_| io::Error::new(ErrorKind::InvalidData, "RSA-AES message failed its check"))?;
        self.step();
        Ok(Some((buf, 2 + len + 16)))
    }
}

/// The session after RSA-AES types 5 and 129: every byte goes through AES-EAX messages.
pub struct AesStream {
    inner: Box<dyn Stream>,
    send: Direction,
    recv: Direction,
    raw: Vec<u8>,
    plain: Vec<u8>,
}

impl Read for AesStream {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        loop {
            if !self.plain.is_empty() {
                let n = out.len().min(self.plain.len());
                out[..n].copy_from_slice(&self.plain[..n]);
                self.plain.drain(..n);
                return Ok(n);
            }
            if let Some((data, used)) = self.recv.open(&self.raw)? {
                self.raw.drain(..used);
                self.plain.extend_from_slice(&data);
                continue;
            }
            let mut chunk = [0u8; 16384];
            let n = self.inner.read(&mut chunk)?;
            if n == 0 {
                return Ok(0);
            }
            self.raw.extend_from_slice(&chunk[..n]);
        }
    }
}

impl Write for AesStream {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        let sealed = self.send.seal(data);
        let mut rest = &sealed[..];
        while !rest.is_empty() {
            match self.inner.write(rest) {
                Ok(0) => return Err(io::Error::new(ErrorKind::WriteZero, "closed")),
                Ok(n) => rest = &rest[n..],
                Err(e) if is_timeout(&e) => continue,
                Err(e) => return Err(e),
            }
        }
        Ok(data.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

fn padded(n: &BigUint, size: usize) -> Vec<u8> {
    let b = n.to_bytes_be();
    let mut out = vec![0u8; size.saturating_sub(b.len())];
    out.extend_from_slice(&b);
    out
}

fn hash(bits256: bool, parts: &[&[u8]]) -> Vec<u8> {
    if bits256 {
        let mut h = Sha256::new();
        for p in parts {
            h.update(p);
        }
        h.finalize().to_vec()
    } else {
        let mut h = Sha1::new();
        for p in parts {
            h.update(p);
        }
        h.finalize().to_vec()
    }
}

pub struct Credentials {
    pub username: String,
    pub password: String,
}

/// Reads one encrypted message's worth of plain bytes until `n` are there.
fn read_plain(conn: &mut Conn, dir: &mut Direction, pending: &mut Vec<u8>, n: usize) -> io::Result<Vec<u8>> {
    while pending.len() < n {
        loop {
            if let Some((data, used)) = dir.open(&conn.buf)? {
                conn.buf.drain(..used);
                pending.extend_from_slice(&data);
                break;
            }
            conn.wait_for(conn.buf.len() + 1, T)?;
        }
    }
    Ok(pending.drain(..n).collect())
}

/// Runs the RSA-AES handshake. `want_username` picks the credentials subtype.
/// Returns the credentials; for the all-encrypted types the connection is wrapped on success.
pub fn handshake(conn: &mut Conn, key: &RsaPrivateKey, bits256: bool, all_encrypted: bool, want_username: bool) -> io::Result<(Credentials, Box<dyn FnOnce(&mut Conn)>)> {
    let server_bits = key.size() * 8;
    let size = key.size();
    let n = padded(key.n(), size);
    let e = padded(key.e(), size);
    let mut msg = (server_bits as u32).to_be_bytes().to_vec();
    msg.extend_from_slice(&n);
    msg.extend_from_slice(&e);
    conn.send(&msg)?;

    let client_bits = conn.read_u32(T)? as usize;
    if !(1024..=8192).contains(&client_bits) {
        return Err(io::Error::new(ErrorKind::InvalidData, "client RSA key size out of range"));
    }
    let csize = client_bits.div_ceil(8);
    let cn = conn.read_n(csize, T)?;
    let ce = conn.read_n(csize, T)?;
    let client_key = RsaPublicKey::new(BigUint::from_bytes_be(&cn), BigUint::from_bytes_be(&ce)).map_err(|e| io::Error::new(ErrorKind::InvalidData, e.to_string()))?;

    let rsize = if bits256 { 32 } else { 16 };
    let mut server_random = vec![0u8; rsize];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut server_random);
    let encrypted = client_key.encrypt(&mut rand::thread_rng(), Pkcs1v15Encrypt, &server_random).map_err(|e| io::Error::other(e.to_string()))?;
    let mut msg = (encrypted.len() as u16).to_be_bytes().to_vec();
    msg.extend_from_slice(&encrypted);
    conn.send(&msg)?;

    let len = conn.read_u16(T)? as usize;
    if len != size {
        return Err(io::Error::new(ErrorKind::InvalidData, "client random has the wrong size"));
    }
    let data = conn.read_n(len, T)?;
    let client_random = key.decrypt(Pkcs1v15Encrypt, &data).map_err(|_| io::Error::new(ErrorKind::InvalidData, "could not decrypt the client random"))?;
    if client_random.len() != rsize {
        return Err(io::Error::new(ErrorKind::InvalidData, "client random has the wrong length"));
    }

    let klen = rsize;
    let recv_key = hash(bits256, &[&client_random, &server_random])[..klen].to_vec();
    let send_key = hash(bits256, &[&server_random, &client_random])[..klen].to_vec();
    let mut send = Direction::new(&send_key);
    let mut recv = Direction::new(&recv_key);

    let sb = (server_bits as u32).to_be_bytes();
    let cb = (client_bits as u32).to_be_bytes();
    let server_hash = hash(bits256, &[&sb, &n, &e, &cb, &cn, &ce]);
    conn.send(&send.seal(&server_hash))?;
    let mut pending = Vec::new();
    let got = read_plain(conn, &mut recv, &mut pending, server_hash.len())?;
    let expected = hash(bits256, &[&cb, &cn, &ce, &sb, &n, &e]);
    if !super::vncauth::same(&got, &expected) {
        return Err(io::Error::new(ErrorKind::InvalidData, "RSA-AES key hashes differ"));
    }
    conn.send(&send.seal(&[if want_username { SUBTYPE_USER_PASS } else { SUBTYPE_PASS }]))?;
    let ulen = read_plain(conn, &mut recv, &mut pending, 1)?[0] as usize;
    let user = read_plain(conn, &mut recv, &mut pending, ulen)?;
    let plen = read_plain(conn, &mut recv, &mut pending, 1)?[0] as usize;
    let pass = read_plain(conn, &mut recv, &mut pending, plen)?;
    let creds = Credentials { username: String::from_utf8_lossy(&user).into_owned(), password: String::from_utf8_lossy(&pass).into_owned() };
    let finish: Box<dyn FnOnce(&mut Conn)> = if all_encrypted {
        Box::new(move |conn: &mut Conn| {
            let raw = std::mem::take(&mut conn.buf);
            conn.wrap(|inner| Box::new(AesStream { inner, send, recv, raw, plain: pending }));
            conn.encrypted = true;
        })
    } else {
        Box::new(|_conn: &mut Conn| {})
    };
    Ok((creds, finish))
}

/// The viewer's side of the same steps (tests): returns the two directions as the client sees them.
pub fn client_handshake<S: Read + Write>(s: &mut S, bits256: bool, username: &str, password: &str) -> io::Result<(Direction, Direction, u8)> {
    let mut b4 = [0u8; 4];
    s.read_exact(&mut b4)?;
    let sbits = u32::from_be_bytes(b4) as usize;
    let ssize = sbits.div_ceil(8);
    let mut sn = vec![0u8; ssize];
    let mut se = vec![0u8; ssize];
    s.read_exact(&mut sn)?;
    s.read_exact(&mut se)?;
    let server_key = RsaPublicKey::new(BigUint::from_bytes_be(&sn), BigUint::from_bytes_be(&se)).map_err(io::Error::other)?;
    let ckey = RsaPrivateKey::new(&mut rand::thread_rng(), 1024).map_err(io::Error::other)?;
    let csize = ckey.size();
    let cn = padded(ckey.n(), csize);
    let ce = padded(ckey.e(), csize);
    let mut msg = ((csize * 8) as u32).to_be_bytes().to_vec();
    msg.extend_from_slice(&cn);
    msg.extend_from_slice(&ce);
    s.write_all(&msg)?;
    let mut b2 = [0u8; 2];
    s.read_exact(&mut b2)?;
    let mut enc = vec![0u8; u16::from_be_bytes(b2) as usize];
    s.read_exact(&mut enc)?;
    let server_random = ckey.decrypt(Pkcs1v15Encrypt, &enc).map_err(io::Error::other)?;
    let rsize = if bits256 { 32 } else { 16 };
    let mut client_random = vec![0u8; rsize];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut client_random);
    let enc = server_key.encrypt(&mut rand::thread_rng(), Pkcs1v15Encrypt, &client_random).map_err(io::Error::other)?;
    let mut msg = (enc.len() as u16).to_be_bytes().to_vec();
    msg.extend_from_slice(&enc);
    s.write_all(&msg)?;
    let mut send = Direction::new(&hash(bits256, &[&client_random, &server_random])[..rsize]);
    let mut recv = Direction::new(&hash(bits256, &[&server_random, &client_random])[..rsize]);
    let read_msg = |s: &mut S, recv: &mut Direction| -> io::Result<Vec<u8>> {
        let mut h = [0u8; 2];
        s.read_exact(&mut h)?;
        let len = u16::from_be_bytes(h) as usize;
        let mut rest = vec![0u8; len + 16];
        s.read_exact(&mut rest)?;
        let mut all = h.to_vec();
        all.extend_from_slice(&rest);
        Ok(recv.open(&all)?.expect("whole message").0)
    };
    let sb = (sbits as u32).to_be_bytes();
    let cb = ((csize * 8) as u32).to_be_bytes();
    let got = read_msg(s, &mut recv)?;
    if got != hash(bits256, &[&sb, &sn, &se, &cb, &cn, &ce]) {
        return Err(io::Error::other("server hash differs"));
    }
    s.write_all(&send.seal(&hash(bits256, &[&cb, &cn, &ce, &sb, &sn, &se])))?;
    let subtype = read_msg(s, &mut recv)?[0];
    let mut creds = vec![username.len() as u8];
    creds.extend_from_slice(username.as_bytes());
    creds.push(password.len() as u8);
    creds.extend_from_slice(password.as_bytes());
    s.write_all(&send.seal(&creds))?;
    Ok((send, recv, subtype))
}
