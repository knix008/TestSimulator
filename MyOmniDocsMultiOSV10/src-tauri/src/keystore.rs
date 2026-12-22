//! Signing keys the system keeps: on Windows the user's certificate store ("Personal"), whose keys
//! may sit on a smart card or a token behind its CNG provider. The PDF core lists them
//! (`pdf.keyStores`) and asks for a signature over a SHA-256 hash; the private key never leaves the store.
//! A token's PKCS #11 module (`library`) is reached through `pkcs11.rs`.

use base64::Engine;
use serde_json::{json, Value};

fn b64(data: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(data)
}

#[cfg(windows)]
mod win {
    use windows::core::w;
    use windows::Win32::Security::Cryptography::*;

    const ENCODING: CERT_QUERY_ENCODING_TYPE = CERT_QUERY_ENCODING_TYPE(X509_ASN_ENCODING.0 | PKCS_7_ASN_ENCODING.0);

    /// The user's personal certificate store.
    pub struct Store(pub HCERTSTORE);

    impl Store {
        pub fn personal() -> Result<Store, String> {
            unsafe { CertOpenSystemStoreW(None, w!("MY")) }.map(Store).map_err(|e| format!("certificate store: {e}"))
        }
    }

    impl Drop for Store {
        fn drop(&mut self) {
            unsafe {
                let _ = CertCloseStore(Some(self.0), 0);
            }
        }
    }

    fn encoded(c: *const CERT_CONTEXT) -> Vec<u8> {
        unsafe { std::slice::from_raw_parts((*c).pbCertEncoded, (*c).cbCertEncoded as usize).to_vec() }
    }

    fn property(c: *const CERT_CONTEXT, id: u32) -> Option<Vec<u8>> {
        let mut size = 0u32;
        unsafe { CertGetCertificateContextProperty(c, id, None, &mut size) }.ok()?;
        let mut out = vec![0u8; size as usize];
        unsafe { CertGetCertificateContextProperty(c, id, Some(out.as_mut_ptr().cast()), &mut size) }.ok()?;
        out.truncate(size as usize);
        Some(out)
    }

    /// The certificates up to the root, the signer's own left out (DER).
    fn chain(c: *const CERT_CONTEXT) -> Vec<Vec<u8>> {
        let para = CERT_CHAIN_PARA { cbSize: std::mem::size_of::<CERT_CHAIN_PARA>() as u32, ..Default::default() };
        let mut ctx: *mut CERT_CHAIN_CONTEXT = std::ptr::null_mut();
        let mut out = Vec::new();
        unsafe {
            if CertGetCertificateChain(None, c, None, None, &para, 0, None, &mut ctx).is_ok() && !ctx.is_null() {
                if (*ctx).cChain > 0 {
                    let simple = *(*ctx).rgpChain;
                    for i in 1..(*simple).cElement as usize {
                        let element = *(*simple).rgpElement.add(i);
                        out.push(encoded((*element).pCertContext));
                    }
                }
                CertFreeCertificateChain(ctx);
            }
        }
        out
    }

    /// `(thumbprint in hex, certificate, chain)` of each certificate with a private key.
    pub fn list(store: &Store) -> Vec<(String, Vec<u8>, Vec<Vec<u8>>)> {
        let mut out = Vec::new();
        let mut c: *mut CERT_CONTEXT = std::ptr::null_mut();
        loop {
            c = unsafe { CertEnumCertificatesInStore(store.0, (!c.is_null()).then_some(c as *const _)) };
            if c.is_null() {
                break;
            }
            // A private key: named by its provider, or (kept in memory) held as a handle.
            if [CERT_KEY_PROV_INFO_PROP_ID, CERT_KEY_CONTEXT_PROP_ID, CERT_NCRYPT_KEY_HANDLE_PROP_ID].iter().all(|id| property(c, *id).is_none()) {
                continue;
            }
            let Some(hash) = property(c, CERT_HASH_PROP_ID) else { continue };
            let thumb: String = hash.iter().map(|b| format!("{b:02x}")).collect();
            out.push((thumb, encoded(c), chain(c)));
        }
        out
    }

    /// A signature over the SHA-256 `hash` with the key of the certificate whose thumbprint is `handle`.
    pub fn sign(store: &Store, handle: &str, pin: &str, hash: &[u8; 32], rsa: bool) -> Result<Vec<u8>, String> {
        let thumb: Vec<u8> = (0..handle.len() / 2).filter_map(|i| u8::from_str_radix(handle.get(i * 2..i * 2 + 2)?, 16).ok()).collect();
        if thumb.len() != 20 {
            return Err("the certificate's thumbprint is not valid".into());
        }
        let blob = CRYPT_INTEGER_BLOB { cbData: 20, pbData: thumb.as_ptr() as *mut u8 };
        let c = unsafe { CertFindCertificateInStore(store.0, ENCODING, 0, CERT_FIND_SHA1_HASH, Some((&blob as *const CRYPT_INTEGER_BLOB).cast()), None) };
        if c.is_null() {
            return Err("the certificate is no longer in the store".into());
        }
        let result = (|| {
            let mut key = HCRYPTPROV_OR_NCRYPT_KEY_HANDLE::default();
            let mut spec = CERT_KEY_SPEC::default();
            let mut free = windows::core::BOOL::default();
            let acquired = unsafe { CryptAcquireCertificatePrivateKey(c, CRYPT_ACQUIRE_ONLY_NCRYPT_KEY_FLAG, None, &mut key, Some(&mut spec), Some(&mut free)) };
            let nkey = match acquired {
                Ok(()) => NCRYPT_KEY_HANDLE(key.0),
                // A key held by the certificate itself (one imported into memory): its handle stays the certificate's.
                Err(e) => match property(c, CERT_NCRYPT_KEY_HANDLE_PROP_ID).filter(|v| v.len() == std::mem::size_of::<usize>()) {
                    Some(v) => {
                        free = false.into();
                        NCRYPT_KEY_HANDLE(usize::from_ne_bytes(v.try_into().unwrap()))
                    }
                    None => return Err(format!("the certificate's private key: {e}")),
                },
            };
            let signed = (|| {
                if !pin.is_empty() {
                    let wide: Vec<u16> = pin.encode_utf16().chain(Some(0)).collect();
                    let bytes = unsafe { std::slice::from_raw_parts(wide.as_ptr().cast::<u8>(), wide.len() * 2) };
                    unsafe { NCryptSetProperty(NCRYPT_HANDLE(nkey.0), NCRYPT_PIN_PROPERTY, bytes, NCRYPT_FLAGS(0)) }.map_err(|e| format!("PIN: {e}"))?;
                }
                let pad = BCRYPT_PKCS1_PADDING_INFO { pszAlgId: BCRYPT_SHA256_ALGORITHM };
                let (info, flags) = if rsa { (Some((&pad as *const BCRYPT_PKCS1_PADDING_INFO).cast()), NCRYPT_PAD_PKCS1_FLAG) } else { (None, NCRYPT_FLAGS(0)) };
                let mut size = 0u32;
                unsafe { NCryptSignHash(nkey, info, hash, None, &mut size, flags) }.map_err(|e| format!("signing: {e}"))?;
                let mut sig = vec![0u8; size as usize];
                unsafe { NCryptSignHash(nkey, info, hash, Some(&mut sig), &mut size, flags) }.map_err(|e| format!("signing: {e}"))?;
                sig.truncate(size as usize);
                Ok(sig)
            })();
            if free.as_bool() {
                unsafe {
                    let _ = NCryptFreeObject(NCRYPT_HANDLE(nkey.0));
                }
            }
            signed
        })();
        unsafe {
            let _ = CertFreeCertificateContext(Some(c));
        }
        result
    }

    /// A store of the identities of a PKCS #12 file whose keys live only as long as the store (for tests).
    #[cfg(test)]
    pub fn from_p12(p12: &[u8], password: &str) -> Result<Store, String> {
        let blob = CRYPT_INTEGER_BLOB { cbData: p12.len() as u32, pbData: p12.as_ptr() as *mut u8 };
        let wide: Vec<u16> = password.encode_utf16().chain(Some(0)).collect();
        unsafe { PFXImportCertStore(&blob, windows::core::PCWSTR(wide.as_ptr()), CRYPT_KEY_FLAGS(PKCS12_NO_PERSIST_KEY.0 | PKCS12_ALWAYS_CNG_KSP.0)) }.map(Store).map_err(|e| format!("PFX: {e}"))
    }
}

/// A PKCS #12 file the tests put in place of the user's store.
#[cfg(all(test, windows))]
static TEST_P12: std::sync::Mutex<Option<(Vec<u8>, String)>> = std::sync::Mutex::new(None);

#[cfg(windows)]
fn open_store() -> Result<win::Store, String> {
    #[cfg(test)]
    if let Some((p12, password)) = TEST_P12.lock().unwrap().clone() {
        return win::from_p12(&p12, &password);
    }
    win::Store::personal()
}

/// `pdf.keyStores`: the system's identities, and a token's when `library` names its module.
fn list(args: &Value) -> Result<Vec<Value>, String> {
    if let Some(library) = args.get("library").and_then(|l| l.as_str()).filter(|l| !l.is_empty()) {
        return crate::pkcs11::list(library, args.get("pin").and_then(|p| p.as_str()).unwrap_or(""));
    }
    #[cfg(windows)]
    {
        let store = open_store()?;
        Ok(win::list(&store).into_iter().map(|(handle, cert, chain)| json!({ "store": "system", "handle": handle, "cert": b64(&cert), "chain": chain.iter().map(|c| b64(c)).collect::<Vec<_>>() })).collect())
    }
    #[cfg(not(windows))]
    {
        Ok(Vec::new())
    }
}

fn sign(store: &str, handle: &str, pin: &str, hash: &[u8; 32], rsa: bool) -> Result<Vec<u8>, String> {
    if let Some(library) = store.strip_prefix("pkcs11:") {
        return crate::pkcs11::sign(library, handle, pin, hash, rsa);
    }
    #[cfg(windows)]
    {
        win::sign(&open_store()?, handle, pin, hash, rsa)
    }
    #[cfg(not(windows))]
    {
        let _ = (handle, pin, hash, rsa);
        Err("this system's certificate store is not reachable; use a token's PKCS #11 module".into())
    }
}

pub fn install() {
    pdfcore::host::set_key_store(pdfcore::host::KeyStore { list: Box::new(list), sign: Box::new(sign) });
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    /// A one-page file.
    fn tiny_pdf() -> Vec<u8> {
        let bodies = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>"];
        let mut out = b"%PDF-1.7\n".to_vec();
        let mut offs = Vec::new();
        for (i, b) in bodies.iter().enumerate() {
            offs.push(out.len());
            out.extend(format!("{} 0 obj\n{b}\nendobj\n", i + 1).bytes());
        }
        let xref = out.len();
        out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", bodies.len() + 1).bytes());
        for o in offs {
            out.extend(format!("{o:010} 00000 n \n").bytes());
        }
        out.extend(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", bodies.len() + 1).bytes());
        out
    }

    #[test]
    fn signs_a_pdf_with_a_key_the_store_keeps() {
        // An identity from the core, in a store of its own whose key lives in memory only.
        let made = pdfcore::api::call("pdf.certCreate", &json!({ "name": "Store Test", "password": "pw", "keyType": "rsa2048", "seed": "c3RvcmU=" })).unwrap();
        let p12 = base64::engine::general_purpose::STANDARD.decode(made["p12"].as_str().unwrap()).unwrap();
        let store = win::from_p12(&p12, "pw").unwrap();
        let found = win::list(&store);
        assert_eq!(found.len(), 1, "the identity is not listed");
        let hash: [u8; 32] = Sha256::digest(b"x").into();
        assert!(win::sign(&store, &"0".repeat(40), "", &hash, true).is_err(), "an unknown thumbprint signed");
        let direct = win::sign(&store, &found[0].0, "", &hash, true).unwrap();
        assert_eq!(direct.len(), 256);

        // Through the core: listed by pdf.keyStores, then a signature the core verifies.
        *TEST_P12.lock().unwrap() = Some((p12, "pw".into()));
        install();
        let items = pdfcore::api::call("pdf.keyStores", &json!({})).unwrap();
        let item = &items[0];
        assert_eq!(item["info"]["subject"], "Store Test", "{item}");
        let doc = pdfcore::api::call("pdf.open", &json!({ "name": "t.pdf", "data": b64(&tiny_pdf()) })).unwrap();
        let id = doc["id"].clone();
        pdfcore::api::call("pdf.sign", &json!({ "id": id, "key": item, "page": 0, "rect": [100, 600, 200, 60], "reason": "Store" })).unwrap();
        let s = pdfcore::api::call("pdf.signatures", &json!({ "id": id })).unwrap();
        assert_eq!(s[0]["valid"], true, "{}", s[0]);
        assert_eq!(s[0]["signer"]["subject"], "Store Test");
    }
}
