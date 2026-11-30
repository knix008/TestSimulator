//! Tests of authenticode.rs: PE files signed by Windows (test/fixtures/authenticode, made by
//! scripts/make-authenticode-fixtures.mjs with throw-away certificates) and PE files signed here with fixed ECDSA
//! keys (countersignatures, RFC 3161 tokens, nested signatures, tampering).
use super::*;
use crate::util::no_progress;
use p256::ecdsa::signature::hazmat::PrehashSigner;

fn fixture(name: &str) -> Vec<u8> {
    let path = format!("{}/../../test/fixtures/authenticode/{name}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn sigs(data: &[u8]) -> Vec<Signature> {
    verify(&data.to_vec(), Some(1_790_000_000)).expect("a PE file").1
}

// ───────── DER writing

fn der(tag: u8, content: &[u8]) -> Vec<u8> {
    let n = content.len();
    let mut v = vec![tag];
    if n < 0x80 {
        v.push(n as u8);
    } else if n < 0x100 {
        v.extend([0x81, n as u8]);
    } else if n < 0x10000 {
        v.extend([0x82, (n >> 8) as u8, n as u8]);
    } else {
        v.extend([0x83, (n >> 16) as u8, (n >> 8) as u8, n as u8]);
    }
    v.extend(content);
    v
}
fn seq(parts: &[Vec<u8>]) -> Vec<u8> {
    der(0x30, &parts.concat())
}
fn set(parts: &[Vec<u8>]) -> Vec<u8> {
    der(0x31, &parts.concat())
}
fn oid_der(dotted: &str) -> Vec<u8> {
    let p: Vec<u64> = dotted.split('.').map(|x| x.parse().unwrap()).collect();
    let mut body = vec![(p[0] * 40 + p[1]) as u8];
    for &v in &p[2..] {
        let mut chunk = vec![(v & 0x7F) as u8];
        let mut rest = v >> 7;
        while rest > 0 {
            chunk.push((rest & 0x7F) as u8 | 0x80);
            rest >>= 7;
        }
        chunk.reverse();
        body.extend(chunk);
    }
    der(6, &body)
}
fn int(v: &[u8]) -> Vec<u8> {
    let mut b = v.to_vec();
    if b.first().is_some_and(|&x| x & 0x80 != 0) {
        b.insert(0, 0);
    }
    der(2, &b)
}
fn octets(b: &[u8]) -> Vec<u8> {
    der(4, b)
}
fn null() -> Vec<u8> {
    der(5, &[])
}
fn name_der(cn: &str) -> Vec<u8> {
    seq(&[set(&[seq(&[oid_der("2.5.4.10"), der(0x0C, b"MyHexaMaster Tests")])]), set(&[seq(&[oid_der("2.5.4.3"), der(0x0C, cn.as_bytes())])])])
}
fn alg_id(hash: &str) -> Vec<u8> {
    let o = match hash {
        "sha1" => "1.3.14.3.2.26",
        "sha256" => "2.16.840.1.101.3.4.2.1",
        "sha384" => "2.16.840.1.101.3.4.2.2",
        _ => unreachable!(),
    };
    seq(&[oid_der(o), null()])
}
fn attribute(o: &str, values: &[Vec<u8>]) -> Vec<u8> {
    seq(&[oid_der(o), set(values)])
}

// ───────── keys and certificates

enum TKey {
    P256(p256::ecdsa::SigningKey),
    P384(p384::ecdsa::SigningKey),
}

impl TKey {
    fn p256(seed: u8) -> TKey {
        TKey::P256(p256::ecdsa::SigningKey::from_slice(&[seed; 32]).unwrap())
    }
    fn p384(seed: u8) -> TKey {
        TKey::P384(p384::ecdsa::SigningKey::from_slice(&[seed; 48]).unwrap())
    }
    fn hash(&self) -> &'static str {
        match self {
            TKey::P256(_) => "sha256",
            TKey::P384(_) => "sha384",
        }
    }
    fn sig_alg(&self) -> Vec<u8> {
        seq(&[oid_der(match self {
            TKey::P256(_) => "1.2.840.10045.4.3.2",
            TKey::P384(_) => "1.2.840.10045.4.3.3",
        })])
    }
    fn spki(&self) -> Vec<u8> {
        let (curve, point) = match self {
            TKey::P256(k) => ("1.2.840.10045.3.1.7", k.verifying_key().to_encoded_point(false).as_bytes().to_vec()),
            TKey::P384(k) => ("1.3.132.0.34", k.verifying_key().to_encoded_point(false).as_bytes().to_vec()),
        };
        seq(&[seq(&[oid_der("1.2.840.10045.2.1"), oid_der(curve)]), der(3, &[&[0u8][..], &point].concat())])
    }
    /// A DER ECDSA signature of the bytes (hashed with the key's own digest).
    fn sign(&self, data: &[u8]) -> Vec<u8> {
        let hashed = digest(self.hash(), &[data]).unwrap();
        match self {
            TKey::P256(k) => {
                let s: p256::ecdsa::Signature = k.sign_prehash(&hashed).unwrap();
                s.to_der().as_bytes().to_vec()
            }
            TKey::P384(k) => {
                let s: p384::ecdsa::Signature = k.sign_prehash(&hashed).unwrap();
                s.to_der().as_bytes().to_vec()
            }
        }
    }
}

/// A certificate of `subject` (key `key`) issued by `issuer`, signed with `signer` (no extensions).
fn cert(serial: u8, issuer: &str, subject: &str, validity: (&str, &str), key: &TKey, signer: &TKey) -> Vec<u8> {
    cert_ext(serial, issuer, subject, validity, key, signer, &[])
}

/// A certificate with extensions (`ext`: Extension elements).
fn cert_ext(serial: u8, issuer: &str, subject: &str, validity: (&str, &str), key: &TKey, signer: &TKey, ext: &[Vec<u8>]) -> Vec<u8> {
    let mut parts = vec![
        der(0xA0, &int(&[2])),
        int(&[serial]),
        signer.sig_alg(),
        name_der(issuer),
        seq(&[der(0x17, validity.0.as_bytes()), der(0x17, validity.1.as_bytes())]),
        name_der(subject),
        key.spki(),
    ];
    if !ext.is_empty() {
        parts.push(der(0xA3, &seq(ext)));
    }
    let tbs = seq(&parts);
    let sig = signer.sign(&tbs);
    seq(&[tbs, signer.sig_alg(), der(3, &[&[0u8][..], &sig].concat())])
}

/// extendedKeyUsage with these purposes
fn ext_eku(oids: &[&str]) -> Vec<u8> {
    seq(&[oid_der("2.5.29.37"), octets(&seq(&oids.iter().map(|o| oid_der(o)).collect::<Vec<_>>()))])
}
/// basicConstraints (critical): cA and an optional path length
fn ext_basic(ca: bool, path: Option<u8>) -> Vec<u8> {
    let mut v = Vec::new();
    if ca {
        v.push(der(1, &[0xFF]));
    }
    if let Some(p) = path {
        v.push(int(&[p]));
    }
    seq(&[oid_der("2.5.29.19"), der(1, &[0xFF]), octets(&seq(&v))])
}
/// keyUsage: digitalSignature (bit 0), keyCertSign (5), cRLSign (6) as asked
fn ext_key_usage(cert_sign: bool) -> Vec<u8> {
    let byte = 0x80 | if cert_sign { 0x06 } else { 0x02 };
    seq(&[oid_der("2.5.29.15"), der(1, &[0xFF]), octets(&der(3, &[1, byte]))])
}
const CODE_SIGNING: &str = "1.3.6.1.5.5.7.3.3";
const TIME_STAMPING: &str = "1.3.6.1.5.5.7.3.8";

/// A CRL of `issuer` signed with `key`: (serial, revocation date as UTCTime) entries.
fn crl_der(issuer: &str, key: &TKey, entries: &[(u8, &str)]) -> Vec<u8> {
    let mut tbs = vec![int(&[1]), key.sig_alg(), name_der(issuer), der(0x17, b"260101000000Z"), der(0x17, b"270101000000Z")];
    if !entries.is_empty() {
        tbs.push(seq(&entries.iter().map(|(n, d)| seq(&[int(&[*n]), der(0x17, d.as_bytes())])).collect::<Vec<_>>()));
    }
    let tbs = seq(&tbs);
    let sig = key.sign(&tbs);
    seq(&[tbs, key.sig_alg(), der(3, &[&[0u8][..], &sig].concat())])
}

// ───────── PE files

/// The same 1 KiB PE32+ as scripts/make-authenticode-fixtures.mjs.
fn tiny_pe() -> Vec<u8> {
    tiny_pe_sized(0x200)
}

/// The PE with `raw` bytes of .text raw data (from file offset 0x200; pages of 4 KiB for the page hashes).
fn tiny_pe_sized(raw: usize) -> Vec<u8> {
    let mut b = vec![0u8; 0x200 + raw];
    let mut w = |o: usize, v: &[u8]| b[o..o + v.len()].copy_from_slice(v);
    w(0, b"MZ");
    w(0x3C, &0x40u32.to_le_bytes());
    w(0x40, b"PE\0\0");
    w(0x44, &0x8664u16.to_le_bytes());
    w(0x46, &1u16.to_le_bytes());
    w(0x54, &0xF0u16.to_le_bytes());
    w(0x56, &0x22u16.to_le_bytes());
    let o = 0x58;
    w(o, &0x20Bu16.to_le_bytes());
    w(o + 16, &0x1000u32.to_le_bytes());
    w(o + 24, &0x1_4000_0000u64.to_le_bytes());
    w(o + 32, &0x1000u32.to_le_bytes());
    w(o + 36, &0x200u32.to_le_bytes());
    w(o + 56, &0x2000u32.to_le_bytes());
    w(o + 60, &0x200u32.to_le_bytes());
    w(o + 68, &3u16.to_le_bytes());
    w(o + 108, &16u32.to_le_bytes());
    let s = o + 0xF0;
    w(s, b".text");
    w(s + 8, &(raw as u32).to_le_bytes());
    w(s + 12, &0x1000u32.to_le_bytes());
    w(s + 16, &(raw as u32).to_le_bytes());
    w(s + 20, &0x200u32.to_le_bytes());
    w(s + 36, &0x6000_0020u32.to_le_bytes());
    w(0x200, &[0x31, 0xC0, 0xC3]);
    w(0x210, b"MyHexaMaster Authenticode test (built)");
    for k in (0x400..0x200 + raw).step_by(97) {
        b[k] = (k % 251) as u8;
    }
    b
}

/// The page hash table of signtool /ph, written plainly over the bytes: the header page (without the checksum and
/// the certificate table entry, zero-padded to 4 KiB), every 4 KiB of each section (zero-padded), then the end.
fn ref_page_table(image: &[u8], alg: &str) -> Vec<u8> {
    let le32 = |o: usize| u32::from_le_bytes(image[o..o + 4].try_into().unwrap()) as usize;
    let opt = le32(0x3C) + 24;
    let (checksum, secdir, headers) = (opt + 64, opt + 112 + 32, le32(opt + 60));
    let mut header = [&image[..checksum], &image[checksum + 4..secdir], &image[secdir + 8..headers]].concat();
    header.resize(header.len() + 4096 - headers, 0);
    let mut out = [vec![0u8; 4], digest(alg, &[&header]).unwrap()].concat();
    let sections = u16::from_le_bytes([image[0x46], image[0x47]]) as usize;
    let mut end = 0;
    for k in 0..sections {
        let at = opt + 0xF0 + 40 * k;
        let (size, raw) = (le32(at + 16), le32(at + 20));
        for page in (0..size).step_by(4096) {
            let mut data = image[raw + page..raw + (page + 4096).min(size)].to_vec();
            data.resize(4096, 0);
            out.extend(((raw + page) as u32).to_le_bytes());
            out.extend(digest(alg, &[&data]).unwrap());
        }
        end = raw + size;
    }
    out.extend((end as u32).to_le_bytes());
    out.extend(vec![0u8; digest(alg, &[]).unwrap().len()]);
    out
}

/// The PE with a certificate table of one WIN_CERTIFICATE holding `blob`.
fn with_table(image: &[u8], blob: &[u8]) -> Vec<u8> {
    let mut d = image.to_vec();
    let entry = 8 + blob.len();
    let padded = (entry + 7) & !7;
    let at = 0x58 + 112 + 4 * 8;
    d[at..at + 4].copy_from_slice(&(image.len() as u32).to_le_bytes());
    d[at + 4..at + 8].copy_from_slice(&(padded as u32).to_le_bytes());
    d.extend((entry as u32).to_le_bytes());
    d.extend(0x0200u16.to_le_bytes());
    d.extend(2u16.to_le_bytes());
    d.extend(blob);
    d.resize(image.len() + padded, 0);
    d
}

struct Party {
    key: TKey,
    name: &'static str,
    issuer: &'static str,
    serial: u8,
    cert: Vec<u8>,
}

struct Pki {
    root: Party,
    leaf: Party,
    tsa: Party,
}

const VALID: (&str, &str) = ("250101000000Z", "350101000000Z");

/// A root CA (basicConstraints cA, keyUsage keyCertSign), a code-signing leaf and a time-stamping TSA under it.
fn pki(leaf_validity: (&str, &str)) -> Pki {
    let root_key = TKey::p256(1);
    let root_cert = cert_ext(1, "Built Root", "Built Root", VALID, &root_key, &root_key, &[ext_basic(true, None), ext_key_usage(true)]);
    let leaf_key = TKey::p256(2);
    let leaf_cert = cert_ext(2, "Built Root", "Built Signer", leaf_validity, &leaf_key, &root_key, &[ext_eku(&[CODE_SIGNING])]);
    let tsa_key = TKey::p256(3);
    let tsa_cert = cert_ext(3, "Built Root", "Built TSA", VALID, &tsa_key, &root_key, &[ext_eku(&[TIME_STAMPING])]);
    Pki {
        root: Party { key: root_key, name: "Built Root", issuer: "Built Root", serial: 1, cert: root_cert },
        leaf: Party { key: leaf_key, name: "Built Signer", issuer: "Built Root", serial: 2, cert: leaf_cert },
        tsa: Party { key: tsa_key, name: "Built TSA", issuer: "Built Root", serial: 3, cert: tsa_cert },
    }
}

/// A SignerInfo of `who` (issued by `issuer`) over the SET of `auth`, with unsigned attributes made from its
/// encrypted digest. Returns (SignerInfo, encrypted digest).
fn signer_info_der(who: &Party, issuer: &str, auth: &[Vec<u8>], unauth: &dyn Fn(&[u8]) -> Vec<Vec<u8>>) -> (Vec<u8>, Vec<u8>) {
    let sig = who.key.sign(&set(auth));
    let mut parts = vec![int(&[1]), seq(&[name_der(issuer), int(&[who.serial])]), alg_id(who.key.hash()), der(0xA0, &auth.concat()), who.key.sig_alg(), octets(&sig)];
    let u = unauth(&sig);
    if !u.is_empty() {
        parts.push(der(0xA1, &u.concat()));
    }
    (seq(&parts), sig)
}

fn content_info(signed_data: Vec<u8>) -> Vec<u8> {
    seq(&[oid_der("1.2.840.113549.1.7.2"), der(0xA0, &signed_data)])
}

#[derive(Default, Clone, Copy)]
struct Opts {
    pkcs9: bool,
    rfc3161: bool,
    /// the messageDigest attribute over something else
    bad_message_digest: bool,
    /// the PKCS#9 countersignature's messageDigest over something else
    bad_countersig: bool,
    /// a nested P-384 / SHA-384 signature
    nested: bool,
    /// page hashes of this algorithm ("sha1": v1, "sha256": v2) in SpcPeImageData
    page_hashes: Option<&'static str>,
    /// the page hash table with a wrong hash for page 1
    bad_page: bool,
    /// an embedded CRL of the root: (revoked serial, date) entries, and whether it is signed by the root's key
    crl: Option<(&'static [(u8, &'static str)], bool)>,
}

/// An Authenticode ContentInfo for `image` signed by `signer` (certificates `certs`).
fn authenticode(image: &[u8], pki: &Pki, signer: &Party, certs: &[&[u8]], o: Opts) -> Vec<u8> {
    let alg = signer.key.hash();
    let image_digest = image_digest(&image.to_vec(), alg).unwrap();
    // SpcLink: a file name, or the page hashes as SpcSerializedObject (moniker)
    let link = match o.page_hashes {
        None => der(0xA2, &der(0x80, &[])),
        Some(ph) => {
            let mut table = ref_page_table(image, ph);
            if o.bad_page {
                let md = digest(ph, &[]).unwrap().len();
                table[(4 + md) + 4] ^= 0xFF;
            }
            let oid = if ph == "sha1" { "1.3.6.1.4.1.311.2.3.1" } else { "1.3.6.1.4.1.311.2.3.2" };
            let serialized = set(&[seq(&[oid_der(oid), set(&[octets(&table)])])]);
            let class_id = [0xA6, 0xB5, 0x86, 0xD5, 0xB4, 0xA1, 0x24, 0x66, 0xAE, 0x05, 0xA2, 0x17, 0xDA, 0x8E, 0x60, 0xD6];
            der(0xA1, &[octets(&class_id), octets(&serialized)].concat())
        }
    };
    let spc = seq(&[
        seq(&[oid_der("1.3.6.1.4.1.311.2.1.15"), seq(&[der(3, &[0]), der(0xA0, &link)])]),
        seq(&[alg_id(alg), octets(&image_digest)]),
    ]);
    let (_, _, r) = tlv(&spc, 0).unwrap();
    let value = &spc[r]; // the content digest covers the value of the SEQUENCE
    let md = if o.bad_message_digest { digest(alg, &[b"other"]).unwrap() } else { digest(alg, &[value]).unwrap() };
    let opus = seq(&[der(0xA0, &der(0x80, &"MyHexa 테스트".encode_utf16().flat_map(|u| u.to_be_bytes()).collect::<Vec<u8>>())), der(0xA1, &der(0x80, b"https://example.invalid/"))]);
    let auth = [
        attribute("1.2.840.113549.1.9.3", &[oid_der("1.3.6.1.4.1.311.2.1.4")]),
        attribute("1.3.6.1.4.1.311.2.1.12", &[opus]),
        attribute("1.2.840.113549.1.9.4", &[octets(&md)]),
    ];
    let unauth = |enc: &[u8]| -> Vec<Vec<u8>> {
        let mut out = Vec::new();
        if o.pkcs9 {
            let md = if o.bad_countersig { digest("sha256", &[b"other"]).unwrap() } else { digest("sha256", &[enc]).unwrap() };
            let cs_auth = [
                attribute("1.2.840.113549.1.9.3", &[oid_der("1.2.840.113549.1.7.1")]),
                attribute("1.2.840.113549.1.9.5", &[der(0x17, b"261128120000Z")]),
                attribute("1.2.840.113549.1.9.4", &[octets(&md)]),
            ];
            let (si, _) = signer_info_der(&pki.tsa, pki.tsa.issuer, &cs_auth, &|_| Vec::new());
            out.push(attribute("1.2.840.113549.1.9.6", &[si]));
        }
        if o.rfc3161 {
            let tst = seq(&[
                int(&[1]),
                oid_der("1.2.3.4.1"),
                seq(&[alg_id("sha256"), octets(&digest("sha256", &[enc]).unwrap())]),
                int(&[7]),
                der(0x18, b"20261128123000.5Z"),
            ]);
            let tok_auth = [
                attribute("1.2.840.113549.1.9.3", &[oid_der("1.2.840.113549.1.9.16.1.4")]),
                attribute("1.2.840.113549.1.9.4", &[octets(&digest("sha256", &[&tst]).unwrap())]),
            ];
            let (si, _) = signer_info_der(&pki.tsa, pki.tsa.issuer, &tok_auth, &|_| Vec::new());
            let sd = seq(&[
                int(&[3]),
                set(&[alg_id("sha256")]),
                seq(&[oid_der("1.2.840.113549.1.9.16.1.4"), der(0xA0, &octets(&tst))]),
                der(0xA0, &[pki.tsa.cert.clone(), pki.root.cert.clone()].concat()),
                set(&[si]),
            ]);
            out.push(attribute("1.3.6.1.4.1.311.3.3.1", &[content_info(sd)]));
        }
        if o.nested {
            let p384 = Party { key: TKey::p384(4), name: "Built Nested", issuer: "Built Nested", serial: 4, cert: Vec::new() };
            let c = cert(4, "Built Nested", "Built Nested", VALID, &p384.key, &p384.key);
            let p384 = Party { cert: c, ..p384 };
            out.push(attribute("1.3.6.1.4.1.311.2.4.1", &[authenticode(image, pki, &p384, &[&p384.cert], Opts::default())]));
        }
        out
    };
    let (si, _) = signer_info_der(signer, signer.issuer, &auth, &unauth);
    let mut all_certs: Vec<u8> = certs.concat();
    if o.pkcs9 {
        all_certs.extend(&pki.tsa.cert);
    }
    let mut sd = vec![int(&[1]), set(&[alg_id(alg)]), seq(&[oid_der("1.3.6.1.4.1.311.2.1.4"), der(0xA0, &spc)]), der(0xA0, &all_certs)];
    if let Some((entries, by_root)) = o.crl {
        let other = TKey::p256(9);
        let key = if by_root { &pki.root.key } else { &other };
        sd.push(der(0xA1, &crl_der(pki.root.name, key, entries)));
    }
    sd.push(set(&[si]));
    content_info(seq(&sd))
}

fn built(o: Opts) -> Vec<u8> {
    built_on(&tiny_pe(), o)
}

fn built_on(image: &[u8], o: Opts) -> Vec<u8> {
    let pki = pki(VALID);
    let image = image.to_vec();
    let blob = authenticode(&image, &pki, &pki.leaf, &[&pki.leaf.cert, &pki.root.cert], o);
    with_table(&image, &blob)
}

// ───────── signatures made by Windows

#[test]
fn windows_rsa_sha256_with_chain() {
    let data = fixture("rsa-sha256.exe");
    let s = sigs(&data);
    assert_eq!(s.len(), 1);
    let s = &s[0];
    assert_eq!(s.errors, Vec::<String>::new());
    assert_eq!(s.digest_alg, "sha256");
    assert!(s.digest_ok, "image digest");
    // the image digest leaves out the checksum, the directory entry and the table: the unsigned file hashes the same
    assert_eq!(s.file_digest, image_digest(&fixture("unsigned.exe"), "sha256").unwrap());
    let sg = s.signer.as_ref().unwrap();
    assert!(sg.message_digest_ok && sg.signature_ok == Some(true));
    assert_eq!(sg.signature_alg, "rsaEncryption");
    assert_eq!(sg.cert.as_ref().unwrap().subject, "/C=KR/O=MyHexaMaster Tests/CN=MyHexaMaster Test Signer");
    assert_eq!(sg.chain.links.len(), 2);
    assert_eq!(sg.chain.links[0].signature_ok, Some(true));
    assert!(!sg.chain.links[0].self_signed);
    assert!(sg.chain.links[1].self_signed && sg.chain.self_signed());
    assert_eq!(sg.chain.end().unwrap().subject, "/C=KR/O=MyHexaMaster Tests/CN=MyHexaMaster Test Root");
    assert_eq!(sg.chain.links[0].cert.key_bits(), Some(2048));
    assert!(s.countersigs.is_empty());
    assert_eq!(s.time, Some((1_790_000_000, "now")));
    assert_eq!(sg.chain.time_valid(), Some(true));
    assert!(s.verified());
}

#[test]
fn windows_rsa_sha1_ecdsa_p256_p384() {
    // ecdsa-p384.exe: a P-384 key; Windows signed it with SHA-256 although SHA-384 was asked for
    for (file, alg, key) in [("rsa-sha1.exe", "sha1", "rsaEncryption"), ("ecdsa-p256.exe", "sha256", "id-ecPublicKey"), ("ecdsa-p384.exe", "sha256", "id-ecPublicKey")] {
        let s = sigs(&fixture(file));
        assert_eq!(s.len(), 1, "{file}");
        let s = &s[0];
        assert_eq!(s.digest_alg, alg, "{file}");
        assert!(s.digest_ok, "{file}: digest");
        let sg = s.signer.as_ref().unwrap();
        assert_eq!(sg.digest_alg, alg, "{file}");
        assert!(sg.message_digest_ok, "{file}: message digest");
        assert_eq!(sg.signature_ok, Some(true), "{file}: signature {:?}", sg.error);
        assert_eq!(sg.chain.links.len(), 1, "{file}");
        assert!(sg.chain.self_signed(), "{file}: self-signed");
        assert_eq!(sg.chain.links[0].cert.key_algorithm, key, "{file}");
        assert!(s.verified(), "{file}");
    }
}

#[test]
fn windows_signature_tampered() {
    // a byte of .text changed: the image digest fails, the signature itself still verifies
    let mut data = fixture("rsa-sha256.exe");
    data[0x210] ^= 0x20;
    let s = &sigs(&data)[0];
    assert!(!s.digest_ok);
    assert_ne!(s.file_digest, s.digest);
    assert_eq!(s.signer.as_ref().unwrap().signature_ok, Some(true));
    assert!(!s.verified());
    // the checksum field is not hashed
    let mut data = fixture("rsa-sha256.exe");
    data[0x58 + 64] ^= 0xFF;
    assert!(sigs(&data)[0].verified());
    // the last byte of the PKCS#7 blob is the end of the encrypted digest (no unsigned attributes): the signature fails
    for file in ["rsa-sha256.exe", "ecdsa-p256.exe"] {
        let mut data = fixture(file);
        let lay = layout(&data).unwrap();
        let (off, _) = lay.cert_table.unwrap();
        // the DER end of the blob (the entry may be padded with zeros)
        let blob = off as usize + 8;
        let (_, _, r) = tlv(&data[blob..], 0).unwrap();
        data[blob + r.end - 1] ^= 0x01;
        let s = &sigs(&data)[0];
        assert!(s.digest_ok, "{file}");
        assert_eq!(s.signer.as_ref().unwrap().signature_ok, Some(false), "{file}");
        assert!(!s.verified(), "{file}");
    }
}

#[test]
fn unsigned_and_not_pe() {
    let r = report(&fixture("unsigned.exe"), &json!({})).unwrap();
    assert_eq!(r["pe"], true);
    assert_eq!(r["signed"], false);
    assert_eq!(r["signers"], json!([]));
    let r = report(&b"just text".to_vec(), &json!({})).unwrap();
    assert_eq!(r["pe"], false);
    // a broken blob is reported, never a panic
    let mut bad = fixture("rsa-sha256.exe");
    let off = layout(&bad).unwrap().cert_table.unwrap().0 as usize;
    for k in (off + 8..bad.len()).step_by(7) {
        bad[k] ^= 0x5A;
    }
    let r = report(&bad, &json!({})).unwrap();
    assert_eq!(r["verified"], false);
}

// ───────── signatures made here

#[test]
fn built_with_timestamps_verifies() {
    let data = built(Opts { pkcs9: true, rfc3161: true, ..Opts::default() });
    let s = sigs(&data);
    assert_eq!(s.len(), 1);
    let s = &s[0];
    assert_eq!(s.errors, Vec::<String>::new());
    assert!(s.digest_ok);
    let sg = s.signer.as_ref().unwrap();
    assert_eq!(sg.program_name.as_deref(), Some("MyHexa 테스트"));
    assert_eq!(sg.more_info.as_deref(), Some("https://example.invalid/"));
    assert_eq!(sg.chain.links.len(), 2);
    assert!(sg.chain.self_signed());
    assert_eq!(s.countersigs.len(), 2);
    let (p9, ts) = (&s.countersigs[0], &s.countersigs[1]);
    assert_eq!((p9.kind, ts.kind), ("pkcs9", "rfc3161"));
    assert!(p9.verified(), "{:?}", (p9.digest_ok, p9.signature_ok, p9.chain.eku_ok()));
    assert!(ts.verified(), "{:?}", (ts.digest_ok, ts.content_ok, ts.signature_ok, ts.chain.eku_ok()));
    assert_eq!(p9.sign_time, Some(1_795_867_200)); // 2026-11-28 12:00:00
    assert_eq!(ts.sign_time, Some(1_795_869_000)); // 12:30:00 (the fraction dropped)
    assert_eq!(ts.signer.as_ref().unwrap().subject, "/O=MyHexaMaster Tests/CN=Built TSA");
    assert_eq!(ts.chain.links.len(), 2);
    assert!(ts.chain.self_signed());
    assert_eq!(s.time, Some((1_795_867_200, "timestamp")));
    assert_eq!(sg.chain.time_valid(), Some(true));
    assert!(s.verified());
}

#[test]
fn built_tampering_is_found() {
    let s = &sigs(&built(Opts { bad_message_digest: true, ..Opts::default() }))[0];
    assert!(s.digest_ok);
    assert!(!s.signer.as_ref().unwrap().message_digest_ok);
    assert_eq!(s.signer.as_ref().unwrap().signature_ok, Some(true));
    assert!(!s.verified());

    let s = &sigs(&built(Opts { pkcs9: true, bad_countersig: true, ..Opts::default() }))[0];
    assert!(s.verified(), "the countersignature is not part of the signature itself");
    assert!(!s.countersigs[0].digest_ok && !s.countersigs[0].verified());

    // a byte of the section: digest fails
    let mut d = built(Opts::default());
    d[0x201] ^= 1;
    assert!(!sigs(&d)[0].digest_ok);

    // the leaf certificate signed with another key than the root's: the chain link fails
    let mut pki = pki(VALID);
    pki.leaf.cert = cert_ext(2, "Built Root", "Built Signer", VALID, &pki.leaf.key, &TKey::p256(9), &[ext_eku(&[CODE_SIGNING])]);
    let image = tiny_pe();
    let blob = authenticode(&image, &pki, &pki.leaf, &[&pki.leaf.cert, &pki.root.cert], Opts::default());
    let s = &sigs(&with_table(&image, &blob))[0];
    let sg = s.signer.as_ref().unwrap();
    assert_eq!(sg.signature_ok, Some(true));
    assert_eq!(sg.chain.links[0].signature_ok, Some(false));
    assert!(!sg.chain.ok() && !s.verified());

    // the root left out: the chain ends at the leaf, not self-signed
    let pki = self::pki(VALID);
    let blob = authenticode(&image, &pki, &pki.leaf, &[&pki.leaf.cert], Opts::default());
    let s = &sigs(&with_table(&image, &blob))[0];
    let sg = s.signer.as_ref().unwrap();
    assert_eq!(sg.chain.links.len(), 1);
    assert_eq!(sg.chain.links[0].signature_ok, None);
    assert!(!sg.chain.self_signed());
    assert!(s.verified(), "a missing issuer is not a failure");
}

#[test]
fn built_validity_against_the_timestamp() {
    // the signer certificate expired before the timestamp (2026-11-28)
    let pki = pki(("250101000000Z", "260101000000Z"));
    let image = tiny_pe();
    let blob = authenticode(&image, &pki, &pki.leaf, &[&pki.leaf.cert, &pki.root.cert], Opts { pkcs9: true, ..Opts::default() });
    let s = &sigs(&with_table(&image, &blob))[0];
    let sg = s.signer.as_ref().unwrap();
    assert_eq!(s.time.map(|t| t.1), Some("timestamp"));
    assert_eq!(sg.chain.links[0].time_valid, Some(false));
    assert_eq!(sg.chain.links[1].time_valid, Some(true));
    assert_eq!(sg.chain.time_valid(), Some(false));
    let r = report(&with_table(&image, &blob), &json!({})).unwrap();
    assert_eq!(r["signers"][0]["timeValid"], false);
    // without timestamp nor `now` there is nothing to check against
    let blob = authenticode(&image, &pki, &pki.leaf, &[&pki.leaf.cert, &pki.root.cert], Opts::default());
    let s = &verify(&with_table(&image, &blob), None).unwrap().1[0];
    assert_eq!(s.time, None);
    assert_eq!(s.signer.as_ref().unwrap().chain.time_valid(), None);
}

#[test]
fn built_nested_signature() {
    let data = built(Opts { nested: true, rfc3161: true, ..Opts::default() });
    let s = sigs(&data);
    assert_eq!(s.len(), 2);
    assert_eq!((s[0].depth, s[1].depth), (0, 1));
    assert_eq!((s[0].digest_alg.as_str(), s[1].digest_alg.as_str()), ("sha256", "sha384"));
    assert!(s[0].verified() && s[1].verified());
    assert_eq!(s[1].signer.as_ref().unwrap().chain.end().unwrap().subject, "/O=MyHexaMaster Tests/CN=Built Nested");
    let r = report(&data, &json!({})).unwrap();
    assert_eq!(r["signers"].as_array().unwrap().len(), 2);
    assert_eq!(r["signers"][1]["nested"], true);
    assert_eq!(r["verified"], true);
}

#[test]
fn engine_report_json() {
    let data = built(Opts { rfc3161: true, ..Opts::default() });
    let r = report(&data, &json!({ "now": 1_790_000_000 })).unwrap();
    assert_eq!(r["pe"], true);
    assert_eq!(r["signed"], true);
    assert_eq!(r["verified"], true);
    let s = &r["signers"][0];
    assert_eq!(s["subject"], "/O=MyHexaMaster Tests/CN=Built Signer");
    assert_eq!(s["digestAlg"], "sha256");
    assert_eq!(s["digest"], s["fileDigest"]);
    assert_eq!(s["digestOk"], true);
    assert_eq!(s["signatureOk"], true);
    assert_eq!(s["chainEnd"], "/O=MyHexaMaster Tests/CN=Built Root");
    assert_eq!(s["selfSigned"], true);
    assert_eq!(s["timeSource"], "timestamp");
    assert_eq!(s["chain"].as_array().unwrap().len(), 2);
    assert_eq!(s["timestamps"][0]["kind"], "rfc3161");
    assert_eq!(s["timestamps"][0]["verified"], true);
    // through the engine, as the page calls it
    let mut e = crate::Engine::default();
    let id = e.call("new", &json!({ "data": crate::util::b64(&data) })).unwrap()["id"].clone();
    let r = e.call("authenticode", &json!({ "id": id })).unwrap();
    assert_eq!(r["verified"], true);
}

// ───────── YARA

fn yara_true(data: &[u8], condition: &str) -> bool {
    let rules = format!("import \"pe\" rule r {{ condition: {condition} }}");
    let r = crate::yara::scan(&data.to_vec(), &json!({ "rules": rules }), &mut no_progress()).unwrap();
    assert_eq!(r["errors"], json!([]), "{condition}: {r}");
    r["matches"].as_array().unwrap().iter().any(|m| m["rule"] == "r")
}

#[test]
fn yara_pe_signature_fields() {
    let data = built(Opts { pkcs9: true, rfc3161: true, ..Opts::default() });
    let s = &sigs(&data)[0];
    let file_digest = hex(&s.file_digest);
    let leaf_thumb = s.signer_cert().unwrap().thumbprint();
    for c in [
        "pe.is_signed == 1 and pe.number_of_signatures == 1".to_string(),
        "pe.signatures[0].verified == 1 and pe.signatures[0].digest_alg == \"sha256\"".into(),
        format!("pe.signatures[0].file_digest == \"{file_digest}\" and pe.signatures[0].digest == pe.signatures[0].file_digest"),
        "pe.signatures[0].subject == \"/O=MyHexaMaster Tests/CN=Built Signer\" and pe.signatures[0].issuer == \"/O=MyHexaMaster Tests/CN=Built Root\"".into(),
        format!("pe.signatures[0].thumbprint == \"{leaf_thumb}\" and pe.signatures[0].serial == \"02\" and pe.signatures[0].version == 3"),
        "pe.signatures[0].number_of_certificates == 3 and pe.signatures[0].certificates[2].subject contains \"TSA\"".into(),
        "pe.signatures[0].signer_info.program_name == \"MyHexa 테스트\" and pe.signatures[0].signer_info.digest_alg == \"sha256\" and pe.signatures[0].signer_info.length == 2".into(),
        "pe.signatures[0].signer_info.chain[1].subject == pe.signatures[0].signer_info.chain[1].issuer".into(),
        "pe.signatures[0].number_of_countersignatures == 2 and pe.signatures[0].countersignatures[0].verified == 1 and pe.signatures[0].countersignatures[1].verified == 1".into(),
        "pe.signatures[0].countersignatures[0].sign_time == 1795867200 and pe.signatures[0].countersignatures[1].digest_alg == \"sha256\" and pe.signatures[0].countersignatures[1].length == 2".into(),
        "pe.signatures[0].countersignatures[1].chain[0].subject contains \"TSA\"".into(),
        "for all s in pe.signatures : ( s.verified and for any c in s.countersignatures : ( c.sign_time > 0 ) )".into(),
        "for any c in pe.signatures[0].certificates : ( c.subject endswith \"Root\" )".into(),
    ] {
        assert!(yara_true(&data, &c), "{c}");
    }
    // tampered: not verified, not signed
    let mut bad = data.clone();
    bad[0x201] ^= 1;
    assert!(yara_true(&bad, "pe.is_signed == 0 and pe.signatures[0].verified == 0 and pe.signatures[0].digest != pe.signatures[0].file_digest"));
    // Windows' signature; an unsigned PE has is_signed 0 and no signatures
    assert!(yara_true(&fixture("rsa-sha256.exe"), "pe.is_signed == 1 and pe.signatures[0].verified == 1 and pe.signatures[0].signer_info.length == 2"));
    assert!(yara_true(&fixture("unsigned.exe"), "pe.is_signed == 0 and pe.number_of_signatures == 0"));
}

// ───────── purposes, CA constraints, revocation, page hashes, valid_on

#[test]
fn windows_certificate_purposes_and_ca() {
    let s = &sigs(&fixture("rsa-sha256.exe"))[0];
    let ch = &s.signer.as_ref().unwrap().chain;
    let (leaf, root) = (&ch.links[0], &ch.links[1]);
    assert!(leaf.cert.eku.as_ref().unwrap().iter().any(|o| o == CODE_SIGNING));
    assert_eq!(leaf.eku_ok, Some(true));
    assert_eq!(leaf.ca_ok, None);
    assert_eq!(root.cert.basic, Some((true, Some(1))));
    assert!(root.cert.key_usage.is_some_and(|k| k & (1 << 5) != 0), "keyCertSign");
    assert_eq!(root.ca_ok, Some(true));
    assert_eq!(leaf.revocation, Revocation::NoCrl);
    let r = report(&fixture("rsa-sha256.exe"), &json!({})).unwrap();
    let s = &r["signers"][0];
    assert_eq!(s["ekuOk"], true);
    assert_eq!(s["caOk"], true);
    assert_eq!(s["revocation"], "noCrl");
    assert_eq!(s["chain"][0]["eku"], json!(["codeSigning"]));
    assert_eq!(s["chain"][1]["ca"], true);
    assert_eq!(s["chain"][1]["keyCertSign"], true);
    assert_eq!(s["pageHashes"], Value::Null);
    // a self-signed leaf is not checked as a CA
    let s = &sigs(&fixture("ecdsa-p256.exe"))[0];
    let l = &s.signer.as_ref().unwrap().chain.links[0];
    assert_eq!((l.eku_ok, l.ca_ok), (Some(true), None));
}

/// The built signature with the leaf / root / TSA certificates replaced.
fn built_with(o: Opts, change: impl Fn(&mut Pki)) -> Signature {
    let mut pki = pki(VALID);
    change(&mut pki);
    let image = tiny_pe();
    let blob = authenticode(&image, &pki, &pki.leaf, &[&pki.leaf.cert, &pki.root.cert], o);
    sigs(&with_table(&image, &blob)).remove(0)
}

#[test]
fn built_purposes_and_ca_constraints() {
    let ok = built_with(Opts { pkcs9: true, ..Opts::default() }, |_| {});
    let ch = &ok.signer.as_ref().unwrap().chain;
    assert_eq!((ch.eku_ok(), ch.ca_ok()), (Some(true), Some(true)));
    assert!(ok.verified() && ok.countersigs[0].verified());
    assert_eq!(ok.countersigs[0].chain.eku_ok(), Some(true));

    // the leaf only for TLS servers: not for code signing
    let s = built_with(Opts::default(), |p| {
        p.leaf.cert = cert_ext(2, "Built Root", "Built Signer", VALID, &p.leaf.key, &p.root.key, &[ext_eku(&["1.3.6.1.5.5.7.3.1"])])
    });
    assert_eq!(s.signer.as_ref().unwrap().chain.eku_ok(), Some(false));
    assert!(!s.verified());
    // anyExtendedKeyUsage, or no extended key usage at all: allowed
    for ext in [vec![ext_eku(&["2.5.29.37.0"])], vec![]] {
        let s = built_with(Opts::default(), |p| p.leaf.cert = cert_ext(2, "Built Root", "Built Signer", VALID, &p.leaf.key, &p.root.key, &ext));
        assert_eq!(s.signer.as_ref().unwrap().chain.eku_ok(), Some(true));
        assert!(s.verified());
    }
    // the issuer is not a CA (v3 without basicConstraints, or cA false), or may not sign certificates (keyUsage
    // without keyCertSign)
    for ext in [vec![ext_key_usage(true)], vec![ext_basic(false, None)], vec![ext_basic(true, None), ext_key_usage(false)]] {
        let s = built_with(Opts::default(), |p| p.root.cert = cert_ext(1, "Built Root", "Built Root", VALID, &p.root.key, &p.root.key, &ext));
        let ch = &s.signer.as_ref().unwrap().chain;
        assert_eq!(ch.links[1].ca_ok, Some(false));
        assert!(ch.links[1].self_signed, "still self-signed");
        assert!(!s.verified());
    }
    // a v1-style root without extensions counts as a CA
    let s = built_with(Opts::default(), |p| p.root.cert = cert(1, "Built Root", "Built Root", VALID, &p.root.key, &p.root.key));
    assert_eq!(s.signer.as_ref().unwrap().chain.ca_ok(), Some(true));
    // a TSA certificate without timeStamping: the countersignatures fail, the signature itself does not
    for ext in [vec![], vec![ext_eku(&[CODE_SIGNING])]] {
        let s = built_with(Opts { pkcs9: true, rfc3161: true, ..Opts::default() }, |p| {
            p.tsa.cert = cert_ext(3, "Built Root", "Built TSA", VALID, &p.tsa.key, &p.root.key, &ext)
        });
        assert_eq!(s.countersigs.len(), 2);
        assert!(s.countersigs.iter().all(|c| c.chain.eku_ok() == Some(false) && !c.verified()));
        assert!(s.verified());
    }
}

#[test]
fn built_path_length_constraint() {
    // root (pathLen) → intermediate CA → leaf: pathLen 0 allows no CA below the root
    for (path, ok) in [(Some(0), false), (Some(1), true), (None, true)] {
        let mut pki = pki(VALID);
        let ca_key = TKey::p256(5);
        pki.root.cert = cert_ext(1, "Built Root", "Built Root", VALID, &pki.root.key, &pki.root.key, &[ext_basic(true, path), ext_key_usage(true)]);
        let mid = cert_ext(5, "Built Root", "Built CA", VALID, &ca_key, &pki.root.key, &[ext_basic(true, None), ext_key_usage(true)]);
        pki.leaf.cert = cert_ext(2, "Built CA", "Built Signer", VALID, &pki.leaf.key, &ca_key, &[ext_eku(&[CODE_SIGNING])]);
        pki.leaf.issuer = "Built CA";
        let image = tiny_pe();
        let blob = authenticode(&image, &pki, &pki.leaf, &[&pki.leaf.cert, &mid, &pki.root.cert], Opts::default());
        let s = &sigs(&with_table(&image, &blob))[0];
        let ch = &s.signer.as_ref().unwrap().chain;
        assert_eq!(ch.links.len(), 3);
        assert_eq!(ch.links[1].ca_ok, Some(true), "the intermediate");
        assert_eq!(ch.links[2].ca_ok, Some(ok), "root pathLen {path:?}");
        assert_eq!(s.verified(), ok);
    }
}

#[test]
fn built_revocation_by_embedded_crl() {
    let run = |o: Opts| {
        let data = built_on(&tiny_pe(), o);
        let r = report(&data, &json!({})).unwrap();
        (sigs(&data).remove(0), r)
    };
    let leaf = |s: &Signature| s.signer.as_ref().unwrap().chain.links[0].revocation.clone();
    // no CRL: offline, nothing to check against
    let (s, _) = run(Opts { pkcs9: true, ..Opts::default() });
    assert_eq!(leaf(&s), Revocation::NoCrl);
    // a CRL of the root that lists another serial: not revoked
    let (s, r) = run(Opts { pkcs9: true, crl: Some((&[(9, "260301000000Z")], true)), ..Opts::default() });
    assert_eq!(leaf(&s), Revocation::NotRevoked);
    assert_eq!(s.countersigs[0].chain.links[0].revocation, Revocation::NotRevoked);
    assert!(s.verified());
    assert_eq!(r["signers"][0]["chain"][0]["revocation"], "notRevoked");
    // the leaf revoked before the timestamp (2026-11-28): the signature fails
    let (s, r) = run(Opts { pkcs9: true, crl: Some((&[(2, "260601000000Z")], true)), ..Opts::default() });
    assert_eq!(leaf(&s), Revocation::Revoked(Some(1_780_272_000)));
    assert!(!s.verified());
    assert_eq!(r["signers"][0]["revocation"], "revoked");
    assert_eq!(r["signers"][0]["revoked"], true);
    assert_eq!(r["signers"][0]["chain"][0]["revocationDate"], 1_780_272_000);
    // revoked after the timestamp: the signature made before it still holds
    let (s, _) = run(Opts { pkcs9: true, crl: Some((&[(2, "261201000000Z")], true)), ..Opts::default() });
    assert!(matches!(leaf(&s), Revocation::RevokedAfter(Some(_))));
    assert!(s.verified());
    // the TSA certificate revoked: the countersignature fails
    let (s, _) = run(Opts { pkcs9: true, crl: Some((&[(3, "260601000000Z")], true)), ..Opts::default() });
    assert!(s.countersigs[0].chain.revoked() && !s.countersigs[0].verified());
    // a CRL that does not verify with the root's key: nothing concluded from it
    let (s, r) = run(Opts { pkcs9: true, crl: Some((&[(2, "260601000000Z")], false)), ..Opts::default() });
    assert_eq!(leaf(&s), Revocation::CrlUnverified);
    assert!(s.verified());
    assert_eq!(r["signers"][0]["revocation"], "crlUnverified");
}

#[test]
fn built_page_hashes_v1_v2() {
    // headers, .text of 0x1400 bytes (two pages, the second zero-padded)
    let image = tiny_pe_sized(0x1400);
    for (alg, md) in [("sha256", 32usize), ("sha1", 20)] {
        let data = built_on(&image, Opts { page_hashes: Some(alg), ..Opts::default() });
        let s = &sigs(&data)[0];
        let ph = s.page_hashes.as_ref().expect("page hashes");
        assert_eq!(ph.alg, alg);
        assert_eq!(ph.pages, 3, "header page and two .text pages");
        assert_eq!(ph.ok, Some(true), "{alg}");
        assert_eq!(ph.mismatch, None);
        assert!(s.verified());
        // the library's table is the reference one
        let table: Vec<u8> = page_table(&data, &layout(&data).unwrap(), alg).unwrap().into_iter().flat_map(|(o, h)| [(o as u32).to_le_bytes().to_vec(), h].concat()).collect();
        assert_eq!(table, ref_page_table(&image, alg));
        assert_eq!(table.len(), 4 * (4 + md));
        // a byte of the second .text page: that page fails (and the image digest)
        let mut bad = data.clone();
        bad[0x200 + 0x1000 + 5] ^= 1;
        let s = &sigs(&bad)[0];
        assert_eq!(s.page_hashes.as_ref().unwrap().mismatch, Some((2, 0x1200)));
        assert!(!s.digest_ok && !s.verified());
        // the checksum is not part of the header page
        let mut ck = data.clone();
        ck[0x58 + 64] ^= 0xFF;
        assert_eq!(sigs(&ck)[0].page_hashes.as_ref().unwrap().ok, Some(true));
    }
    // a wrong hash in the signed table: the image digest holds, the page check does not
    let data = built_on(&image, Opts { page_hashes: Some("sha256"), bad_page: true, ..Opts::default() });
    let s = &sigs(&data)[0];
    assert!(s.digest_ok);
    assert_eq!(s.page_hashes.as_ref().unwrap().mismatch, Some((1, 0x200)));
    assert!(!s.verified());
    let r = report(&data, &json!({})).unwrap();
    assert_eq!(r["signers"][0]["pageHashes"]["ok"], false);
    assert_eq!(r["signers"][0]["pageHashes"]["mismatchPage"], 1);
    assert_eq!(r["signers"][0]["pageHashes"]["mismatchOffset"], 0x200);
    assert_eq!(r["signers"][0]["pageHashes"]["alg"], "sha256");
}

#[test]
fn yara_valid_on() {
    let data = built(Opts::default());
    // the leaf: 2025-01-01 … 2035-01-01
    for (c, want) in [
        ("pe.signatures[0].valid_on(1795867200)", true),
        ("pe.signatures[0].valid_on(1735689600) and pe.signatures[0].valid_on(2051222400)", true),
        ("pe.signatures[0].valid_on(1735689599)", false),
        ("pe.signatures[0].valid_on(2051222401)", false),
        ("pe.signatures[0].valid_on(pe.signatures[0].not_before)", true),
        ("for any s in pe.signatures : ( s.valid_on(1795867200) )", true),
        ("for all i in (0..pe.number_of_signatures - 1) : ( pe.signatures[i].valid_on(1600000000) )", false),
        ("not defined pe.signatures[1].valid_on(1795867200)", true),
    ] {
        assert_eq!(yara_true(&data, c), want, "{c}");
    }
    assert!(yara_true(&fixture("rsa-sha256.exe"), "pe.signatures[0].valid_on(1790000000) and not pe.signatures[0].valid_on(2240000000)"));
    // errors: not a call, not a number, not on signatures
    for bad in ["pe.signatures[0].valid_on", "pe.signatures[0].valid_on(\"x\")", "pe.sections[0].valid_on(1)"] {
        let rules = format!("import \"pe\" rule r {{ condition: {bad} }}");
        let r = crate::yara::scan(&data.to_vec(), &json!({ "rules": rules }), &mut no_progress()).unwrap();
        assert_ne!(r["errors"], json!([]), "{bad}");
    }
}

/// test/fixtures/authenticode/built-full.exe (for the web test): page hashes v2, an embedded CRL of the root that
/// does not list the leaf, PKCS#9 and RFC 3161 timestamps. ECDSA signing is deterministic (RFC 6979), so the file
/// is rebuilt byte for byte; MYHEXA_WRITE_FIXTURES=1 writes it again.
#[test]
fn built_fixture_is_current() {
    let data = built_on(&tiny_pe_sized(0x1400), Opts { pkcs9: true, rfc3161: true, page_hashes: Some("sha256"), crl: Some((&[(9, "260301000000Z")], true)), ..Opts::default() });
    let path = format!("{}/../../test/fixtures/authenticode/built-full.exe", env!("CARGO_MANIFEST_DIR"));
    if std::env::var("MYHEXA_WRITE_FIXTURES").is_ok() {
        std::fs::write(&path, &data).unwrap();
    }
    assert_eq!(fixture("built-full.exe"), data, "rebuild with MYHEXA_WRITE_FIXTURES=1");
    let s = &sigs(&data)[0];
    assert!(s.verified() && s.countersigs.iter().all(Countersig::verified));
    assert_eq!(s.page_hashes.as_ref().unwrap().ok, Some(true));
    assert_eq!(s.signer.as_ref().unwrap().chain.links[0].revocation, Revocation::NotRevoked);
}
