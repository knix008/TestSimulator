use super::der;
use super::*;
use rsa::traits::PublicKeyParts;
use std::sync::OnceLock;

macro_rules! fixture {
    ($name:literal) => {
        include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/", $name)).as_slice()
    };
}

/// 2024-01-02T03:04:05Z
const NOW: i64 = 1_704_164_645;

fn identity() -> &'static Identity {
    static ID: OnceLock<Identity> = OnceLock::new();
    ID.get_or_init(|| {
        let mut rng = Rng::new(&[7u8; 64]);
        create_self_signed("Jane Signer", "Example Org", "jane@example.com", 365, NOW, 2048, &mut rng).unwrap()
    })
}

fn same_key(a: &PrivKey, b: &PrivKey) -> bool {
    a.pkcs8() == b.pkcs8()
}

#[test]
fn rng_output_differs_by_seed_and_call() {
    use rand_core::RngCore;
    let mut a = Rng::new(&[1u8; 64]);
    let mut b = Rng::new(&[2u8; 64]);
    let (mut x, mut y, mut z) = ([0u8; 40], [0u8; 40], [0u8; 40]);
    a.fill_bytes(&mut x);
    a.fill_bytes(&mut y);
    b.fill_bytes(&mut z);
    assert_ne!(x, y);
    assert_ne!(x, z);
    assert_ne!(x, [0u8; 40]);
}

#[test]
fn time_encoding() {
    assert_eq!(der::iso(NOW), "2024-01-02T03:04:05Z");
    let t = der::time(NOW);
    assert_eq!(t[0], der::UTC_TIME);
    assert_eq!(der::parse_time(&der::parse_one(&t).unwrap()).unwrap(), NOW);
    let late = der::parts_to_unix(2051, 3, 4, 5, 6, 7);
    let g = der::time(late);
    assert_eq!(g[0], der::GENERALIZED_TIME);
    assert_eq!(der::iso(der::parse_time(&der::parse_one(&g).unwrap()).unwrap()), "2051-03-04T05:06:07Z");
    // Offsets and fractions.
    let t = der::tlv(der::GENERALIZED_TIME, b"20240102120405.123+0900");
    assert_eq!(der::iso(der::parse_time(&der::parse_one(&t).unwrap()).unwrap()), "2024-01-02T03:04:05Z");
}

#[test]
fn ber_indefinite_and_constructed_octets() {
    // SEQUENCE (indefinite) { [0] (indefinite) { OCTET STRING constructed { "ab", "cd" } } } + zero padding
    let data = [0x30, 0x80, 0xA0, 0x80, 0x24, 0x08, 0x04, 0x02, b'a', b'b', 0x04, 0x02, b'c', b'd', 0, 0, 0, 0, 0, 0, 0, 0];
    let seq = der::parse_one(&data).unwrap();
    assert_eq!(seq.raw.len(), 18);
    let inner = seq.reader().next().unwrap().reader().next().unwrap();
    assert_eq!(inner.octets().unwrap(), b"abcd");
    assert_eq!(der::oid_to_string(&der::oid_bytes("1.2.840.113549.1.9.16.2.47")).unwrap(), "1.2.840.113549.1.9.16.2.47");
}

#[test]
fn self_signed_certificate_fields() {
    let id = identity();
    let info = cert_info(&id.cert).unwrap();
    assert_eq!(info.subject, "Jane Signer");
    assert_eq!(info.organization, "Example Org");
    assert_eq!(info.email, "jane@example.com");
    assert_eq!(info.issuer, "Jane Signer");
    assert_eq!(info.issuer_org, "Example Org");
    assert_eq!(info.serial.len(), 32);
    assert_eq!(info.not_before, "2024-01-02T03:04:05Z");
    assert_eq!(info.not_after, "2025-01-01T03:04:05Z");
    assert!(info.self_signed);
    assert_eq!(info.key_bits, 2048);
    assert!(cert_signed_by(&id.cert, &id.cert));
    let json = serde_json::to_string(&info).unwrap();
    assert!(json.contains("\"issuerOrg\":\"Example Org\"") && json.contains("\"selfSigned\":true"), "{json}");

    // Extensions present.
    let c = x509::parse_cert(&id.cert).unwrap();
    let ids: Vec<&str> = c.extensions.iter().map(|e| e.0.as_str()).collect();
    for want in ["2.5.29.19", "2.5.29.15", "2.5.29.37", "2.5.29.14", "2.5.29.17"] {
        assert!(ids.contains(&want), "missing extension {want}");
    }
    assert!(c.extensions.iter().any(|e| e.0 == "2.5.29.15" && e.1));
}

#[test]
fn validity_after_2049_uses_generalized_time() {
    let mut rng = Rng::new(b"late validity seed bytes ......................................");
    let now = der::parts_to_unix(2049, 6, 1, 0, 0, 0);
    let id = create_self_signed("Late", "", "", 400, now, 1024, &mut rng).unwrap();
    let info = cert_info(&id.cert).unwrap();
    assert_eq!(info.not_before, "2049-06-01T00:00:00Z");
    assert_eq!(info.not_after, "2050-07-06T00:00:00Z");
    assert_eq!(info.email, "");
    assert_eq!(info.organization, "");
    let c = x509::parse_cert(&id.cert).unwrap();
    assert_eq!(c.not_before.tag, der::UTC_TIME);
    assert_eq!(c.not_after.tag, der::GENERALIZED_TIME);
    assert!(!c.extensions.iter().any(|e| e.0 == "2.5.29.17"));
}

#[test]
fn p12_round_trip_and_wrong_password() {
    let id = identity();
    let mut rng = Rng::new(&[9u8; 64]);
    let p12 = p12_write(id, "s3cret pässword", "Jane", &mut rng);
    let back = p12_read(&p12, "s3cret pässword").unwrap();
    assert_eq!(back.cert, id.cert);
    assert!(back.chain.is_empty());
    assert!(same_key(&back.key, &id.key));
    assert_eq!(p12_read(&p12, "wrong").unwrap_err(), "password");
    assert_eq!(p12_read(&p12, "").unwrap_err(), "password");

    // Empty password and a chain.
    let mut with_chain = id.clone();
    with_chain.chain.push(fixture!("signed.p7s").to_vec()); // any bytes: carried, not parsed
    let p12 = p12_write(&with_chain, "", "", &mut rng);
    let back = p12_read(&p12, "").unwrap();
    assert_eq!(back.cert, id.cert);
    assert_eq!(back.chain.len(), 1);
}

#[test]
fn p12_other_pbes2_parameters() {
    let id = identity();
    let mut rng = Rng::new(&[3u8; 64]);
    for (prf, bits) in [(Hash::Sha1, 128), (Hash::Sha512, 192), (Hash::Sha224, 256), (Hash::Sha384, 128)] {
        let p12 = pkcs12::p12_write_with(id, "pw", "x", &mut rng, prf, bits);
        let back = p12_read(&p12, "pw").unwrap();
        assert!(same_key(&back.key, &id.key), "{prf:?} {bits}");
        assert_eq!(p12_read(&p12, "pX").unwrap_err(), "password");
    }
}

fn check_fixture(data: &[u8], chain: usize) {
    let id = p12_read(data, "test").unwrap();
    let info = cert_info(&id.cert).unwrap();
    assert_eq!(info.subject, "Test Signer");
    assert_eq!(info.email, "signer@example.com");
    assert_eq!(info.issuer, "Test Root");
    assert!(!info.self_signed);
    assert_eq!(id.chain.len(), chain);
    let cert_key = spki_rsa(&x509::parse_cert(&id.cert).unwrap().spki).unwrap();
    assert_eq!(cert_key.n().to_bytes_be(), id.key.public());
    if chain > 0 {
        assert!(cert_signed_by(&id.cert, &id.chain[0]));
        assert!(!cert_signed_by(&id.chain[0], &id.cert));
        let root = cert_info(&id.chain[0]).unwrap();
        assert!(root.self_signed);
        assert_eq!(root.subject, "Test Root");
    }
    assert_eq!(p12_read(data, "nope").unwrap_err(), "password");
}

#[test]
fn p12_fixtures_modern() {
    check_fixture(fixture!("modern.p12"), 1);
}

#[test]
fn p12_fixtures_legacy_3des_rc2_40() {
    check_fixture(fixture!("legacy.p12"), 1);
}

#[test]
fn p12_fixtures_rc2_128_sha1_mac() {
    check_fixture(fixture!("rc2.p12"), 0);
}

#[test]
fn p12_fixtures_aes128_aes192_sha512_mac() {
    check_fixture(fixture!("aes.p12"), 0);
}

#[test]
fn p12_fixtures_unencrypted() {
    check_fixture(fixture!("plain.p12"), 0);
}

#[test]
fn elliptic_curve_keys() {
    let id = p12_read(fixture!("ec.p12"), "test").unwrap();
    let mut rng = Rng::new(&[5u8; 64]);
    // Kept as a file and read again; signs; the other key does not open what is sealed for it.
    let back = p12_read(&p12_write(&id, "pw", "x", &mut rng), "pw").unwrap();
    assert!(same_key(&back.key, &id.key) && back.cert == id.cert);
    let parts: [&[u8]; 1] = [b"signed with a curve"];
    let r = cms_verify(&cms_sign(&sha256(parts[0]), &id, Some(NOW)).unwrap(), &parts);
    assert!(r.digest_ok && r.signature_ok, "{r:?}");
    for (name, curve) in [("ec256.p12", "P-256"), ("ec384.p12", "P-384")] {
        let data: &[u8] = if name == "ec256.p12" { fixture!("ec256.p12") } else { fixture!("ec384.p12") };
        let one = p12_read(data, "test").unwrap();
        assert!(can_seal(&one.cert), "{curve}");
        // With an RSA holder beside it.
        let env = seal(b"the secret of the file", &[identity().cert.clone(), one.cert.clone()], &mut rng).unwrap();
        for who in [identity(), &one] {
            assert_eq!(unseal(&env, who).unwrap(), b"the secret of the file", "{curve}");
        }
        assert_eq!(unseal(&env, &id).unwrap_err(), "another certificate opens this file");
        if let Ok(dir) = std::env::var("SEALED_OUT") {
            std::fs::write(format!("{dir}/{name}.cms"), &env).unwrap();
        }
    }
    // Sealed by another toolkit: both curves, other wrappings and hashes, the key named by its identifier.
    for (env, data) in [
        (fixture!("ec256.cms"), fixture!("ec256.p12")),
        (fixture!("ec384.cms"), fixture!("ec384.p12")),
        (fixture!("ec256-keyid.cms"), fixture!("ec256.p12")),
    ] {
        assert_eq!(unseal(env, &p12_read(data, "test").unwrap()).unwrap(), b"sealed elsewhere");
    }
}

#[test]
fn cms_sign_and_verify() {
    let id = identity();
    let parts: [&[u8]; 2] = [b"%PDF-1.7 first range ", b"second range %%EOF"];
    let digest = sha256(&parts.concat());
    let cms = cms_sign(&digest, id, Some(NOW)).unwrap();

    let r = cms_verify(&cms, &parts);
    assert!(r.digest_ok && r.signature_ok, "{r:?}");
    assert_eq!(r.error, None);
    assert_eq!(r.digest_algorithm, "SHA-256");
    assert_eq!(r.signing_time.as_deref(), Some("2024-01-02T03:04:05Z"));
    assert_eq!(r.signer.as_ref().unwrap().subject, "Jane Signer");
    assert!(r.chain.is_empty());
    let json = serde_json::to_string(&r).unwrap();
    assert!(json.contains("\"digestOk\":true") && json.contains("\"signingTime\""), "{json}");

    // Zero padding as in a PDF /Contents string.
    let mut padded = cms.clone();
    padded.resize(cms.len() + 4000, 0);
    let r = cms_verify(&padded, &parts);
    assert!(r.digest_ok && r.signature_ok);

    // Tampered content.
    let r = cms_verify(&cms, &[b"%PDF-1.7 first range ", b"second range %%EOF!"]);
    assert!(!r.digest_ok);
    assert!(r.signature_ok);

    // Tampered signature: last byte of the signature value is the last byte of the object.
    let mut bad = cms.clone();
    let n = bad.len();
    bad[n - 1] ^= 0x01;
    let r = cms_verify(&bad, &parts);
    assert!(r.digest_ok);
    assert!(!r.signature_ok);

    // signingCertificateV2 carries the certificate's SHA-256.
    let hash = sha256(&id.cert);
    assert!(cms.windows(32).any(|w| w == hash));
}

#[test]
fn cms_sign_with_chain_orders_issuers() {
    let id = p12_read(fixture!("modern.p12"), "test").unwrap();
    let parts: [&[u8]; 1] = [b"content"];
    let cms = cms_sign(&sha256(b"content"), &id, Some(NOW)).unwrap();
    let r = cms_verify(&cms, &parts);
    assert!(r.digest_ok && r.signature_ok, "{r:?}");
    assert_eq!(r.signer.unwrap().subject, "Test Signer");
    assert_eq!(r.chain.len(), 1);
    assert_eq!(r.chain[0].subject, "Test Root");
}

#[test]
fn cms_fixture_from_other_toolkit() {
    let content = fixture!("content.bin");
    let (a, b) = content.split_at(700);
    let r = cms_verify(fixture!("signed.p7s"), &[a, b]);
    assert!(r.digest_ok && r.signature_ok, "{r:?}");
    assert_eq!(r.digest_algorithm, "SHA-256");
    assert_eq!(r.signer.as_ref().unwrap().subject, "Test Signer");
    assert_eq!(r.chain.len(), 1);
    assert!(r.signing_time.is_some());
    let r = cms_verify(fixture!("signed.p7s"), &[&content[1..]]);
    assert!(!r.digest_ok && r.signature_ok);
}

#[test]
fn cms_fixture_pss_sha384() {
    let r = cms_verify(fixture!("pss.p7s"), &[fixture!("content.bin")]);
    assert!(r.digest_ok && r.signature_ok, "{r:?}");
    assert_eq!(r.digest_algorithm, "SHA-384");
}

#[test]
fn cms_fixture_ec_p256() {
    let r = cms_verify(fixture!("ec.p7s"), &[fixture!("content.bin")]);
    assert!(r.digest_ok);
    assert!(r.signature_ok, "{r:?}");
    assert_eq!(r.error, None);
    let r = cms_verify(fixture!("ec.p7s"), &[b"other content"]);
    assert!(!r.digest_ok);
    let signer = r.signer.unwrap();
    assert_eq!(signer.subject, "EC Signer");
    assert_eq!(signer.key_bits, 256);
}

#[test]
fn cms_garbage_reports_error() {
    let r = cms_verify(b"\x30\x03\x02\x01", &[]);
    assert!(!r.signature_ok && !r.digest_ok);
    assert!(r.error.is_some());
}

/// An elliptic-curve (P-256) authority issuing an RSA certificate: the path is followed and checked.
#[test]
fn ecdsa_issuer_in_a_chain() {
    use p256::ecdsa::{signature::Signer, Signature, SigningKey};
    let sk = SigningKey::from_bytes(&[9u8; 32].into()).unwrap();
    let point = sk.verifying_key().to_encoded_point(false);
    let spki = der::seq(&[
        &der::seq(&[&der::oid(oids::EC_PUBLIC_KEY), &der::oid("1.2.840.10045.3.1.7")]),
        &der::bit_string(point.as_bytes()),
    ]);
    let name = der::seq(&[&der::set_of(&[&der::seq(&[&der::oid(oids::CN), &der::utf8("EC Root")])])]);
    let alg = der::seq(&[&der::oid("1.2.840.10045.4.3.2")]);
    let validity = der::seq(&[&der::time(NOW - 86_400), &der::time(NOW + 86_400 * 3650)]);
    let ext = der::seq(&[&der::oid("2.5.29.19"), &der::boolean(true), &der::octets(&der::seq(&[&der::boolean(true)]))]);
    let tbs = der::seq(&[&der::tlv(der::ctx(0), &der::small_int(2)), &der::small_int(1), &alg, &name, &validity, &name, &spki, &der::tlv(der::ctx(3), &der::seq(&[&ext]))]);
    let sig: Signature = sk.sign(&tbs);
    let root = der::seq(&[&tbs, &alg, &der::bit_string(sig.to_der().as_bytes())]);
    assert!(cert_signed_by(&root, &root), "the root verifies itself");

    // A leaf whose issuer name is the root's, signed by the root's key.
    let leaf_id = identity();
    let leaf = x509::parse_cert(&leaf_id.cert).unwrap();
    let ltbs = der::seq(&[&der::tlv(der::ctx(0), &der::small_int(2)), &der::small_int(2), &alg, &name, &validity, leaf.subject.raw, leaf.spki.raw]);
    let lsig: Signature = sk.sign(&ltbs);
    let leaf_cert = der::seq(&[&ltbs, &alg, &der::bit_string(lsig.to_der().as_bytes())]);
    assert!(cert_signed_by(&leaf_cert, &root));
    let c = check_chain(&leaf_cert, &[], &[(root.clone(), "system")], Some(NOW));
    assert!(c.trusted, "{c:?}");
    assert_eq!(c.source, "system");
    assert_eq!(c.path.len(), 2);
    // Another key does not verify it.
    let other = SigningKey::from_bytes(&[3u8; 32].into()).unwrap();
    let bad: Signature = other.sign(&ltbs);
    let forged = der::seq(&[&ltbs, &alg, &der::bit_string(bad.to_der().as_bytes())]);
    assert!(!check_chain(&forged, &[], &[(root, "system")], Some(NOW)).trusted);
}
