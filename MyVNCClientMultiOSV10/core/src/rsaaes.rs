//! RSA-AES security (types 5, 6, 129, 130), the viewer's side: both sides swap RSA public keys and
//! encrypted randoms, derive AES keys from them, prove they saw the same keys, then the viewer
//! sends its credentials inside AES-EAX messages. Types 5 and 129 keep the whole session encrypted.

use crate::transport::{is_timeout, Stream};
use aes::{Aes128, Aes256};
use eax::aead::{AeadInPlace, KeyInit};
use eax::Eax;
use rsa::traits::PublicKeyParts;
use rsa::{BigUint, Pkcs1v15Encrypt, RsaPrivateKey, RsaPublicKey};
use sha1::Sha1;
use sha2::{Digest, Sha256};
use std::io::{self, ErrorKind, Read, Write};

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
    /// Messages of 2-byte length, the encrypted data, 16-byte tag.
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
        ok.map_err(|_| io::Error::new(ErrorKind::InvalidData, "an encrypted message failed its check"))?;
        self.step();
        Ok(Some((buf, 2 + len + 16)))
    }
}

/// The session after types 5 and 129: every byte goes through AES-EAX messages.
pub struct AesStream {
    inner: Box<dyn Stream>,
    send: Direction,
    recv: Direction,
    raw: Vec<u8>,
    plain: Vec<u8>,
    /// Sealed bytes not yet written (a write that timed out part way).
    out: Vec<u8>,
}

impl AesStream {
    pub fn new(inner: Box<dyn Stream>, send: Direction, recv: Direction) -> AesStream {
        AesStream { inner, send, recv, raw: Vec::new(), plain: Vec::new(), out: Vec::new() }
    }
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
        self.out.extend_from_slice(&sealed);
        self.flush()?;
        Ok(data.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        while !self.out.is_empty() {
            match self.inner.write(&self.out) {
                Ok(0) => return Err(io::Error::new(ErrorKind::WriteZero, "closed")),
                Ok(n) => {
                    self.out.drain(..n);
                }
                Err(e) if is_timeout(&e) => continue,
                Err(e) => return Err(e),
            }
        }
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

/// The server's public key, for the "is this the same server as last time" check.
pub struct ServerKey {
    pub bits: usize,
    /// SHA-256 of the key's modulus and exponent as sent.
    pub fingerprint: Vec<u8>,
}

/// Part one: keys and randoms. Returns the two directions and the server's key; `check` decides
/// whether to go on with that server key (the known-servers check).
pub fn handshake<S: Read + Write>(s: &mut S, bits256: bool, check: &mut dyn FnMut(&ServerKey) -> bool) -> io::Result<(Direction, Direction)> {
    let mut b4 = [0u8; 4];
    s.read_exact(&mut b4)?;
    let sbits = u32::from_be_bytes(b4) as usize;
    if !(1024..=8192).contains(&sbits) {
        return Err(io::Error::new(ErrorKind::InvalidData, "the server's RSA key size is out of range"));
    }
    let ssize = sbits.div_ceil(8);
    let mut sn = vec![0u8; ssize];
    let mut se = vec![0u8; ssize];
    s.read_exact(&mut sn)?;
    s.read_exact(&mut se)?;
    let fingerprint = Sha256::new().chain_update(&sn).chain_update(&se).finalize().to_vec();
    if !check(&ServerKey { bits: sbits, fingerprint }) {
        return Err(io::Error::new(ErrorKind::PermissionDenied, "identity.rejected"));
    }
    let server_key = RsaPublicKey::new(BigUint::from_bytes_be(&sn), BigUint::from_bytes_be(&se)).map_err(io::Error::other)?;
    let ckey = client_key()?;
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
    let server_random = ckey.decrypt(Pkcs1v15Encrypt, &enc).map_err(|_| io::Error::new(ErrorKind::InvalidData, "could not decrypt the server's random"))?;
    let rsize = if bits256 { 32 } else { 16 };
    if server_random.len() != rsize {
        return Err(io::Error::new(ErrorKind::InvalidData, "the server's random has the wrong length"));
    }
    let mut client_random = vec![0u8; rsize];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut client_random);
    let enc = server_key.encrypt(&mut rand::thread_rng(), Pkcs1v15Encrypt, &client_random).map_err(io::Error::other)?;
    let mut msg = (enc.len() as u16).to_be_bytes().to_vec();
    msg.extend_from_slice(&enc);
    s.write_all(&msg)?;
    let mut send = Direction::new(&hash(bits256, &[&client_random, &server_random])[..rsize]);
    let mut recv = Direction::new(&hash(bits256, &[&server_random, &client_random])[..rsize]);
    let sb = (sbits as u32).to_be_bytes();
    let cb = ((csize * 8) as u32).to_be_bytes();
    let got = read_message(s, &mut recv)?;
    if got != hash(bits256, &[&sb, &sn, &se, &cb, &cn, &ce]) {
        return Err(io::Error::new(ErrorKind::InvalidData, "the server's key hash differs: someone may be in between"));
    }
    s.write_all(&send.seal(&hash(bits256, &[&cb, &cn, &ce, &sb, &sn, &se])))?;
    Ok((send, recv))
}

/// Part two: which credentials the server wants (SUBTYPE_USER_PASS or SUBTYPE_PASS).
pub fn subtype<S: Read + Write>(s: &mut S, recv: &mut Direction) -> io::Result<u8> {
    Ok(*read_message(s, recv)?.first().unwrap_or(&SUBTYPE_PASS))
}

/// Part three: the credentials, encrypted.
pub fn send_credentials<S: Read + Write>(s: &mut S, send: &mut Direction, username: &str, password: &str) -> io::Result<()> {
    let user = &username.as_bytes()[..username.len().min(255)];
    let pass = &password.as_bytes()[..password.len().min(255)];
    let mut creds = vec![user.len() as u8];
    creds.extend_from_slice(user);
    creds.push(pass.len() as u8);
    creds.extend_from_slice(pass);
    s.write_all(&send.seal(&creds))
}

fn read_message<S: Read>(s: &mut S, recv: &mut Direction) -> io::Result<Vec<u8>> {
    let mut h = [0u8; 2];
    s.read_exact(&mut h)?;
    let len = u16::from_be_bytes(h) as usize;
    let mut all = vec![0u8; 2 + len + 16];
    all[..2].copy_from_slice(&h);
    s.read_exact(&mut all[2..])?;
    Ok(recv.open(&all)?.ok_or_else(|| io::Error::new(ErrorKind::InvalidData, "short message"))?.0)
}

/// The viewer's RSA key: made once per run (making one takes a moment), 2048 bits.
fn client_key() -> io::Result<RsaPrivateKey> {
    static KEY: std::sync::OnceLock<Result<RsaPrivateKey, String>> = std::sync::OnceLock::new();
    KEY.get_or_init(|| RsaPrivateKey::new(&mut rand::thread_rng(), 2048).map_err(|e| e.to_string())).clone().map_err(io::Error::other)
}

/// Makes the viewer's key ahead of the first connection (in the background at start-up).
pub fn warm_up() {
    std::thread::spawn(|| {
        let _ = client_key();
    });
}
