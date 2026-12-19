//! Files protected for the holders of certificates: the public-key security handler. Written with AES-256;
//! AES and RC4 ones of other programs are opened.

use crate::crypto::{self, Identity, Rng};
use crate::encrypt::{Encryptor, Perms};
use crate::obj::{name, Dict, Model, Obj, Stream};
use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
use rand_core::RngCore;
use sha2::{Digest, Sha256};
use std::sync::Arc;

/// Who may open the file, with which permissions: everybody in a group has the same.
pub fn protect(groups: &[(Vec<Vec<u8>>, Perms)], id: Vec<u8>, seed: &[u8]) -> Result<Encryptor, String> {
    if groups.iter().all(|g| g.0.is_empty()) {
        return Err("a certificate is needed".into());
    }
    let mut rng = Rng::new(seed);
    let mut secret = [0u8; 20];
    rng.fill_bytes(&mut secret);
    let mut h = Sha256::new();
    h.update(secret);
    let mut list = Vec::new();
    for (certs, p) in groups.iter().filter(|g| !g.0.is_empty()) {
        let mut content = secret.to_vec();
        // Bit 2: may change everything, the security too; given when nothing is forbidden.
        let all = p.print && p.copy && p.edit && p.annotate;
        content.extend_from_slice(&((p.p() | 1 | if all { 2 } else { 0 }) as u32).to_be_bytes());
        let env = crypto::seal(&content, certs, &mut rng)?;
        h.update(&env);
        list.push(Obj::Str(env));
    }
    let filter = Dict::new().with("CFM", name("AESV3")).with("AuthEvent", name("DocOpen")).with("Length", 256).with("Recipients", list).with("EncryptMetadata", true);
    let dict = Dict::new()
        .with("Filter", name("Adobe.PubSec"))
        .with("SubFilter", name("adbe.pkcs7.s5"))
        .with("V", 5)
        .with("Length", 256)
        .with("CF", Dict::new().with("DefaultCryptFilter", filter))
        .with("StmF", name("DefaultCryptFilter"))
        .with("StrF", name("DefaultCryptFilter"));
    Ok(Encryptor::with_key(h.finalize().to_vec(), dict, id, rng))
}

#[derive(Clone, Copy, PartialEq)]
enum Cipher {
    None,
    Rc4,
    Aes128,
    Aes256,
}

struct Lock {
    key: Vec<u8>,
    strings: Cipher,
    streams: Cipher,
    metadata: bool,
    perms: Perms,
}

impl Lock {
    fn open(&self, c: Cipher, num: u32, d: &[u8]) -> Vec<u8> {
        let n = num.to_le_bytes();
        let short = |salt: &[u8]| {
            let k = crate::encrypt::md5(&[&self.key, &n[..3], &[0, 0], salt]);
            k[..(self.key.len() + 5).min(16)].to_vec()
        };
        match c {
            Cipher::None => d.to_vec(),
            Cipher::Rc4 => crate::encrypt::rc4(&short(b""), d),
            Cipher::Aes128 | Cipher::Aes256 if d.len() < 16 => Vec::new(),
            Cipher::Aes128 => cbc::Decryptor::<aes::Aes128>::new_from_slices(&short(b"sAlT"), &d[..16]).ok().and_then(|c| c.decrypt_padded_vec_mut::<Pkcs7>(&d[16..]).ok()).unwrap_or_default(),
            Cipher::Aes256 => cbc::Decryptor::<aes::Aes256>::new_from_slices(&self.key, &d[..16]).ok().and_then(|c| c.decrypt_padded_vec_mut::<Pkcs7>(&d[16..]).ok()).unwrap_or_default(),
        }
    }
    fn obj(&self, num: u32, o: Obj) -> Obj {
        match o {
            Obj::Str(s) => Obj::Str(self.open(self.strings, num, &s)),
            Obj::Array(a) => Obj::Array(a.into_iter().map(|x| self.obj(num, x)).collect()),
            Obj::Dict(d) => Obj::Dict(self.dict(num, d)),
            Obj::Stream(s) => {
                let plain = s.dict.is_type("Type", "XRef") || s.dict.is_type("Type", "Metadata") && !self.metadata;
                let data = if plain { s.data.clone() } else { Arc::new(self.open(self.streams, num, &s.data)) };
                Obj::Stream(Stream { dict: self.dict(num, s.dict), data })
            }
            o => o,
        }
    }
    fn dict(&self, num: u32, d: Dict) -> Dict {
        let sig = d.is_type("Type", "Sig");
        Dict(d.0.into_iter().map(|(k, v)| if sig && k == b"Contents" { (k, v) } else { let v = self.obj(num, v); (k, v) }).collect())
    }
}

/// The encryption dictionary, when the file is locked for certificates.
fn locked(data: &[u8]) -> Option<(Dict, Option<u32>)> {
    let (objs, trailer) = crate::raw::scan(data);
    let m = Model { objs, ..Model::default() };
    let e = trailer.get("Encrypt").cloned().or_else(|| m.objs.values().find_map(|o| o.as_dict().filter(|d| d.is_type("Type", "XRef")).and_then(|d| d.get("Encrypt")).cloned()))?;
    let d = m.rdict(&e)?.clone();
    (d.name("Filter") == Some(b"Adobe.PubSec") || d.name("SubFilter").is_some_and(|s| s.starts_with(b"adbe.pkcs7"))).then(|| {
        // Parts of it that stand elsewhere.
        let mut full = d.clone();
        for (_, v) in &mut full.0 {
            *v = m.resolve(v).clone();
        }
        (full, e.as_ref_id())
    })
}

pub fn is_locked(data: &[u8]) -> bool {
    data.windows(12).any(|w| w == b"Adobe.PubSec" || w.starts_with(b"adbe.pkcs7.s")) && locked(data).is_some()
}

/// The file without its lock, and what its holder may do with it.
pub fn open(data: &[u8], id: &Identity) -> Result<(Vec<u8>, Perms), String> {
    let (d, own) = locked(data).ok_or("the file is not protected with certificates")?;
    let empty = Dict::new();
    let cf = d.get("CF").and_then(|o| o.as_dict()).unwrap_or(&empty);
    let filter = |k: &str| d.name(k).and_then(|n| cf.0.iter().find(|x| x.0 == n)).and_then(|x| x.1.as_dict());
    let default = filter("StmF").or_else(|| filter("StrF"));
    let list = default.and_then(|f| f.get("Recipients")).or_else(|| d.get("Recipients"));
    let list: Vec<&[u8]> = match list {
        Some(Obj::Array(a)) => a.iter().filter_map(|o| o.as_str_bytes()).collect(),
        Some(Obj::Str(s)) => vec![s],
        _ => Vec::new(),
    };
    let mut why = "the file names no certificates".to_string();
    let mut secret = None;
    for r in &list {
        match crypto::unseal(r, id) {
            Ok(s) if s.len() >= 20 => {
                secret = Some(s);
                break;
            }
            Ok(_) => why = "the file's key cannot be read".into(),
            Err(e) => why = e,
        }
    }
    let secret = secret.ok_or(why)?;
    let perms = secret.get(20..24).map_or(Perms::from_p(-1), |p| Perms::from_p(i64::from(i32::from_be_bytes([p[0], p[1], p[2], p[3]]))));
    let version = d.get("V").and_then(|v| v.as_f64()).unwrap_or(1.0) as i64;
    let cipher = |k: &str| {
        if version < 4 {
            return Cipher::Rc4;
        }
        match filter(k).and_then(|f| f.name("CFM")) {
            Some(b"AESV3") => Cipher::Aes256,
            Some(b"AESV2") => Cipher::Aes128,
            Some(b"V2") => Cipher::Rc4,
            _ => Cipher::None,
        }
    };
    let metadata = !matches!(default.and_then(|f| f.get("EncryptMetadata")).or_else(|| d.get("EncryptMetadata")), Some(Obj::Bool(false)));
    let mut all = secret[..20].to_vec();
    for r in &list {
        all.extend_from_slice(r);
    }
    if !metadata {
        all.extend_from_slice(&[0xff; 4]);
    }
    let (strings, streams) = (cipher("StrF"), cipher("StmF"));
    let key = if [strings, streams].contains(&Cipher::Aes256) {
        Sha256::digest(&all).to_vec()
    } else {
        let bits = if version == 1 { 40.0 } else { d.get("Length").and_then(|v| v.as_f64()).unwrap_or(128.0) };
        let n = if version >= 4 { 16 } else { (bits / 8.0) as usize }.clamp(5, 16);
        crypto::sha1(&all)[..n].to_vec()
    };
    let lock = Lock { key, strings, streams, metadata, perms };
    let (mut m, trailer) = crate::raw::model_with(data, &|n, o| if Some(n) == own { Obj::Null } else { lock.obj(n, o) });
    m.root = trailer.get("Root").and_then(|r| r.as_ref_id()).filter(|&r| m.dict(r).is_some()).ok_or("invalid PDF")?;
    m.info = trailer.get("Info").and_then(|r| r.as_ref_id()).filter(|&i| m.dict(i).is_some());
    Ok((m.write(), lock.perms))
}
