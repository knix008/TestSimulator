//! Password protection on save: the standard security handler, AES-256 (revision 6) or AES-128
//! (revision 4). Strings and streams of every object are encrypted as the file is written.

use crate::crypto::Rng;
use crate::obj::{name, Dict, Obj, Stream};
use aes::cipher::{block_padding::NoPadding, block_padding::Pkcs7, BlockEncrypt, BlockEncryptMut, KeyInit, KeyIvInit};
use md5::{Digest, Md5};
use rand_core::RngCore;
use serde_json::Value;
use sha2::{Sha256, Sha384, Sha512};
use std::sync::Arc;

const PAD: [u8; 32] = [
    0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08, 0x2E, 0x2E, 0x00,
    0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A,
];

/// What the protected file allows a reader who opens it with the user password (the bits of `/P`).
#[derive(Clone, Copy, Debug)]
pub struct Perms {
    /// Printing at all (bit 3), and at full quality (bit 12; without it only a low-resolution copy).
    pub print: bool,
    pub print_high: bool,
    /// Copying text and pictures (bit 5), and taking text out for accessibility tools (bit 10).
    pub copy: bool,
    pub access: bool,
    /// Changing the document (bit 4), and putting its pages together: insert, rotate, delete, bookmarks (bit 11).
    pub edit: bool,
    pub assemble: bool,
    /// Adding comments and filling fields (bit 6), and filling fields alone (bit 9).
    pub annotate: bool,
    pub fill: bool,
}

impl Perms {
    /// The `/P` value: reserved bits set, permission bits from the flags.
    pub fn p(self) -> i32 {
        let mut p: u32 = 0xFFFF_F0C0;
        for (on, bit) in [
            (self.print, 4),
            (self.print && self.print_high, 2048),
            (self.edit, 8),
            (self.copy, 16),
            (self.access, 512),
            (self.annotate, 32),
            (self.fill || self.annotate, 256),
            (self.assemble || self.edit, 1024),
        ] {
            if on {
                p |= bit;
            }
        }
        p as i32
    }
    pub fn from_p(p: i64) -> Perms {
        let p = p as u32;
        Perms {
            print: p & 4 != 0,
            print_high: p & 4 != 0 && p & 2048 != 0,
            edit: p & 8 != 0,
            copy: p & 16 != 0,
            access: p & 512 != 0,
            annotate: p & 32 != 0,
            fill: p & 256 != 0,
            assemble: p & 1024 != 0,
        }
    }
    /// From `{ print, highPrint, copy, access, edit, assemble, annotate, fill }`; what is left out is allowed,
    /// except the finer ones, which follow the coarse one they belong to.
    pub fn from_json(v: Option<&Value>) -> Perms {
        let get = |k: &str| v.and_then(|v| v.get(k)).and_then(|x| x.as_bool());
        let (print, copy, edit, annotate) = (get("print").unwrap_or(true), get("copy").unwrap_or(true), get("edit").unwrap_or(true), get("annotate").unwrap_or(true));
        Perms {
            print,
            print_high: print && get("highPrint").unwrap_or(true),
            copy,
            access: get("access").unwrap_or(true),
            edit,
            assemble: get("assemble").unwrap_or(edit) || edit,
            annotate,
            fill: get("fill").unwrap_or(annotate) || annotate,
        }
    }
    pub fn json(self) -> Value {
        serde_json::json!({
            "print": self.print, "highPrint": self.print_high, "copy": self.copy, "access": self.access,
            "edit": self.edit, "assemble": self.assemble, "annotate": self.annotate, "fill": self.fill,
        })
    }
    /// Nothing is forbidden.
    pub fn all(self) -> bool {
        self.print && self.print_high && self.copy && self.access && self.edit && self.assemble && self.annotate && self.fill
    }
}

pub struct Encryptor {
    key: Vec<u8>,
    aes256: bool,
    /// The encryption dictionary to write.
    pub dict: Dict,
    /// The file identifier (first `/ID` string) the key depends on.
    pub id: Vec<u8>,
    rng: std::cell::RefCell<Rng>,
}

pub fn md5(parts: &[&[u8]]) -> Vec<u8> {
    let mut h = Md5::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().to_vec()
}

pub fn rc4(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut s: Vec<u8> = (0..=255).collect();
    let mut j = 0u8;
    for i in 0..256 {
        j = j.wrapping_add(s[i]).wrapping_add(key[i % key.len()]);
        s.swap(i, j as usize);
    }
    let (mut i, mut j) = (0u8, 0u8);
    data.iter()
        .map(|&b| {
            i = i.wrapping_add(1);
            j = j.wrapping_add(s[i as usize]);
            s.swap(i as usize, j as usize);
            b ^ s[(s[i as usize].wrapping_add(s[j as usize])) as usize]
        })
        .collect()
}

fn pad32(pw: &str) -> Vec<u8> {
    // Revision 4 passwords are Latin-1; characters beyond it are dropped.
    let mut v: Vec<u8> = pw.chars().filter(|c| (*c as u32) < 256).map(|c| c as u8).take(32).collect();
    let n = v.len();
    v.extend_from_slice(&PAD[..32 - n]);
    v
}

fn aes256_cbc_nopad(key: &[u8], iv: &[u8; 16], data: &[u8]) -> Vec<u8> {
    cbc::Encryptor::<aes::Aes256>::new_from_slices(key, iv).expect("key").encrypt_padded_vec_mut::<NoPadding>(data)
}

/// The hash of ISO 32000-2 algorithm 2.B (revision 6).
fn hash_2b(pw: &[u8], salt: &[u8], udata: &[u8]) -> Vec<u8> {
    let mut k: Vec<u8> = Sha256::new().chain_update(pw).chain_update(salt).chain_update(udata).finalize().to_vec();
    let mut round = 0u32;
    loop {
        let mut k1 = Vec::with_capacity(64 * (pw.len() + k.len() + udata.len()));
        for _ in 0..64 {
            k1.extend_from_slice(pw);
            k1.extend_from_slice(&k);
            k1.extend_from_slice(udata);
        }
        let iv: [u8; 16] = k[16..32].try_into().expect("16");
        let e = cbc::Encryptor::<aes::Aes128>::new_from_slices(&k[..16], &iv)
            .expect("key")
            .encrypt_padded_vec_mut::<NoPadding>(&k1);
        let sum: u32 = e[..16].iter().map(|&b| b as u32).sum();
        k = match sum % 3 {
            0 => Sha256::digest(&e).to_vec(),
            1 => Sha384::digest(&e).to_vec(),
            _ => Sha512::digest(&e).to_vec(),
        };
        round += 1;
        if round >= 64 && (*e.last().expect("block") as u32) <= round - 32 {
            break;
        }
    }
    k.truncate(32);
    k
}

fn utf8_pw(pw: &str) -> Vec<u8> {
    let mut b = pw.as_bytes().to_vec();
    b.truncate(127);
    b
}

impl Encryptor {
    /// AES-256 (`aes256 = true`, revision 6) or AES-128 (revision 4).
    pub fn new(user: &str, owner: &str, perms: Perms, aes256: bool, id: Vec<u8>, seed: &[u8]) -> Encryptor {
        let mut rng = Rng::new(seed);
        let owner = if owner.is_empty() {
            // No owner password given: a random one, so the permissions still hold.
            let mut b = [0u8; 16];
            rng.fill_bytes(&mut b);
            b.iter().map(|x| format!("{x:02x}")).collect::<String>()
        } else {
            owner.to_string()
        };
        let p = perms.p();
        let mut dict = Dict::new().with("Filter", name("Standard"));
        let key;
        if aes256 {
            let mut fk = vec![0u8; 32];
            rng.fill_bytes(&mut fk);
            let mut salts = [0u8; 32];
            rng.fill_bytes(&mut salts);
            let (uvs, uks, ovs, oks) = (&salts[0..8], &salts[8..16], &salts[16..24], &salts[24..32]);
            let upw = utf8_pw(user);
            let opw = utf8_pw(&owner);
            let mut u = hash_2b(&upw, uvs, &[]);
            u.extend_from_slice(uvs);
            u.extend_from_slice(uks);
            let ue = aes256_cbc_nopad(&hash_2b(&upw, uks, &[]), &[0; 16], &fk);
            let mut o = hash_2b(&opw, ovs, &u);
            o.extend_from_slice(ovs);
            o.extend_from_slice(oks);
            let oe = aes256_cbc_nopad(&hash_2b(&opw, oks, &u), &[0; 16], &fk);
            let mut perm_block = [0u8; 16];
            perm_block[..4].copy_from_slice(&p.to_le_bytes());
            perm_block[4..8].copy_from_slice(&[0xff; 4]);
            perm_block[8..12].copy_from_slice(b"Tadb");
            rng.fill_bytes(&mut perm_block[12..16]);
            let cipher = aes::Aes256::new_from_slice(&fk).expect("key");
            let mut block = aes::cipher::generic_array::GenericArray::clone_from_slice(&perm_block);
            cipher.encrypt_block(&mut block);
            let cf = Dict::new()
                .with("StdCF", Dict::new().with("AuthEvent", name("DocOpen")).with("CFM", name("AESV3")).with("Length", 32));
            dict = dict
                .with("V", 5)
                .with("R", 6)
                .with("Length", 256)
                .with("CF", cf)
                .with("StmF", name("StdCF"))
                .with("StrF", name("StdCF"))
                .with("O", Obj::Str(o))
                .with("U", Obj::Str(u))
                .with("OE", Obj::Str(oe))
                .with("UE", Obj::Str(ue))
                .with("P", p as i64)
                .with("Perms", Obj::Str(block.to_vec()))
                .with("EncryptMetadata", true);
            key = fk;
        } else {
            // Algorithm 3: the owner entry.
            let mut h = md5(&[&pad32(&owner)]);
            for _ in 0..50 {
                h = md5(&[&h]);
            }
            let okey = &h[..16];
            let mut o = rc4(okey, &pad32(user));
            for i in 1..=19u8 {
                let k: Vec<u8> = okey.iter().map(|b| b ^ i).collect();
                o = rc4(&k, &o);
            }
            // Algorithm 2: the file key.
            let mut k = md5(&[&pad32(user), &o, &p.to_le_bytes(), &id]);
            for _ in 0..50 {
                k = md5(&[&k[..16]]);
            }
            k.truncate(16);
            // Algorithm 5: the user entry.
            let mut u = rc4(&k, &md5(&[&PAD, &id]));
            for i in 1..=19u8 {
                let kk: Vec<u8> = k.iter().map(|b| b ^ i).collect();
                u = rc4(&kk, &u);
            }
            u.extend_from_slice(&[0u8; 16]);
            let cf = Dict::new()
                .with("StdCF", Dict::new().with("AuthEvent", name("DocOpen")).with("CFM", name("AESV2")).with("Length", 16));
            dict = dict
                .with("V", 4)
                .with("R", 4)
                .with("Length", 128)
                .with("CF", cf)
                .with("StmF", name("StdCF"))
                .with("StrF", name("StdCF"))
                .with("O", Obj::Str(o))
                .with("U", Obj::Str(u))
                .with("P", p as i64);
            key = k;
        }
        Encryptor { key, aes256, dict, id, rng: std::cell::RefCell::new(rng) }
    }

    /// AES-256 with a key made elsewhere (for holders of certificates).
    pub fn with_key(key: Vec<u8>, dict: Dict, id: Vec<u8>, rng: Rng) -> Encryptor {
        Encryptor { key, aes256: true, dict, id, rng: std::cell::RefCell::new(rng) }
    }

    fn object_key(&self, num: u32) -> Vec<u8> {
        if self.aes256 {
            return self.key.clone();
        }
        let n = num.to_le_bytes();
        md5(&[&self.key, &n[..3], &[0, 0], b"sAlT"])[..16].to_vec()
    }

    fn seal(&self, key: &[u8], data: &[u8]) -> Vec<u8> {
        let mut iv = [0u8; 16];
        self.rng.borrow_mut().fill_bytes(&mut iv);
        let body = if self.aes256 {
            cbc::Encryptor::<aes::Aes256>::new_from_slices(key, &iv).expect("key").encrypt_padded_vec_mut::<Pkcs7>(data)
        } else {
            cbc::Encryptor::<aes::Aes128>::new_from_slices(key, &iv).expect("key").encrypt_padded_vec_mut::<Pkcs7>(data)
        };
        let mut out = iv.to_vec();
        out.extend_from_slice(&body);
        out
    }

    /// A copy of object `num` with its strings and stream data encrypted.
    pub fn encrypt_obj(&self, num: u32, o: &Obj) -> Obj {
        let key = self.object_key(num);
        self.walk(&key, o, true)
    }

    fn walk(&self, key: &[u8], o: &Obj, top: bool) -> Obj {
        match o {
            Obj::Str(s) => Obj::Str(self.seal(key, s)),
            Obj::Array(a) => Obj::Array(a.iter().map(|x| self.walk(key, x, false)).collect()),
            Obj::Dict(d) => Obj::Dict(self.walk_dict(key, d)),
            Obj::Stream(s) if top => {
                let dict = self.walk_dict(key, &s.dict);
                // Cross-reference and object streams are never encrypted; the writer makes neither here.
                Obj::Stream(Stream { dict, data: Arc::new(self.seal(key, &s.data)) })
            }
            other => other.clone(),
        }
    }

    fn walk_dict(&self, key: &[u8], d: &Dict) -> Dict {
        // A signature's /Contents stays in the clear (the byte ranges are computed over it).
        let is_sig = d.is_type("Type", "Sig");
        Dict(
            d.0.iter()
                .map(|(k, v)| (k.clone(), if is_sig && k == b"Contents" { v.clone() } else { self.walk(key, v, false) }))
                .collect(),
        )
    }
}

/// The permissions of a file protected with the standard handler, from its raw bytes.
pub fn permissions_of(data: &[u8]) -> Option<Perms> {
    // The /P entry of the encryption dictionary (it is a plain integer, never encrypted).
    let pos = data.windows(8).rposition(|w| w == b"/Encrypt")?;
    let tail = std::str::from_utf8(&data[pos + 8..data.len().min(pos + 40)]).ok()?;
    let num: u32 = tail.split_whitespace().next()?.parse().ok()?;
    let head = format!("\n{num} 0 obj");
    let at = data.windows(head.len()).rposition(|w| w == head.as_bytes())?;
    let body = &data[at..data.len().min(at + 4096)];
    let p = body.windows(3).position(|w| w == b"/P ")?;
    let s: String = body[p + 3..].iter().take_while(|c| c.is_ascii_digit() || **c == b'-').map(|&c| c as char).collect();
    s.parse::<i64>().ok().map(Perms::from_p)
}
