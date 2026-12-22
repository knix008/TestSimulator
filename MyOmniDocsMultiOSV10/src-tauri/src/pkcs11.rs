//! Keys on a smart card or token, through its PKCS #11 module (a .dll, .so or .dylib the maker ships).
//! Lists the certificates the tokens hold and signs a SHA-256 hash there: RSA with PKCS #1 v1.5
//! (`CKM_RSA_PKCS` over the DigestInfo), elliptic curves with `CKM_ECDSA` (r ‖ s). The key never leaves
//! the token. On Windows the module's structures are packed to one byte; elsewhere they are aligned.

use base64::Engine;
use serde_json::{json, Value};
use std::ffi::c_void;
use std::os::raw::c_ulong;

type Ulong = c_ulong;
type Rv = Ulong;

const CKR_OK: Rv = 0;
const CKR_USER_ALREADY_LOGGED_IN: Rv = 0x100;
const CKR_CRYPTOKI_ALREADY_INITIALIZED: Rv = 0x191;
const CKF_SERIAL_SESSION: Ulong = 4;
const CKU_USER: Ulong = 1;
const CKA_CLASS: Ulong = 0;
const CKA_VALUE: Ulong = 0x11;
const CKA_ID: Ulong = 0x102;
const CKO_CERTIFICATE: Ulong = 1;
const CKO_PRIVATE_KEY: Ulong = 3;
const CKM_RSA_PKCS: Ulong = 1;
const CKM_ECDSA: Ulong = 0x1041;
/// The DigestInfo of a SHA-256 hash, before the hash itself.
const SHA256_INFO: [u8; 19] = [0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, 0x04, 0x20];

#[cfg_attr(windows, repr(C, packed))]
#[cfg_attr(not(windows), repr(C))]
#[derive(Clone, Copy)]
pub struct Attribute {
    kind: Ulong,
    value: *mut c_void,
    len: Ulong,
}

#[cfg_attr(windows, repr(C, packed))]
#[cfg_attr(not(windows), repr(C))]
pub struct Mechanism {
    kind: Ulong,
    param: *mut c_void,
    len: Ulong,
}

type FnInit = unsafe extern "C" fn(*mut c_void) -> Rv;
type FnSlots = unsafe extern "C" fn(u8, *mut Ulong, *mut Ulong) -> Rv;
type FnOpen = unsafe extern "C" fn(Ulong, Ulong, *mut c_void, *mut c_void, *mut Ulong) -> Rv;
type FnClose = unsafe extern "C" fn(Ulong) -> Rv;
type FnLogin = unsafe extern "C" fn(Ulong, Ulong, *const u8, Ulong) -> Rv;
type FnAttrs = unsafe extern "C" fn(Ulong, Ulong, *mut Attribute, Ulong) -> Rv;
type FnFindInit = unsafe extern "C" fn(Ulong, *mut Attribute, Ulong) -> Rv;
type FnFind = unsafe extern "C" fn(Ulong, *mut Ulong, Ulong, *mut Ulong) -> Rv;
type FnSignInit = unsafe extern "C" fn(Ulong, *mut Mechanism, Ulong) -> Rv;
type FnSign = unsafe extern "C" fn(Ulong, *const u8, Ulong, *mut u8, *mut Ulong) -> Rv;

/// The functions of a module, read from its CK_FUNCTION_LIST (a version, then the functions in the
/// standard's order).
#[derive(Clone, Copy)]
pub struct Module {
    initialize: FnInit,
    finalize: FnInit,
    slots: FnSlots,
    open: FnOpen,
    close: FnClose,
    login: FnLogin,
    logout: FnClose,
    attrs: FnAttrs,
    find_init: FnFindInit,
    find: FnFind,
    find_final: FnClose,
    sign_init: FnSignInit,
    sign: FnSign,
}

impl Module {
    /// # Safety
    /// `list` points at a module's CK_FUNCTION_LIST.
    pub unsafe fn from_list(list: *const u8) -> Result<Module, String> {
        if list.is_null() {
            return Err("the module gave no functions".into());
        }
        // The version is two bytes; packed on Windows, the functions follow at once.
        let start = if cfg!(windows) { 2 } else { std::mem::align_of::<usize>() };
        let at = |i: usize| -> Result<usize, String> {
            let p = unsafe { (list.add(start + i * std::mem::size_of::<usize>()) as *const usize).read_unaligned() };
            if p == 0 { Err(format!("the module lacks function {i}")) } else { Ok(p) }
        };
        unsafe {
            Ok(Module {
                initialize: std::mem::transmute::<usize, FnInit>(at(0)?),
                finalize: std::mem::transmute::<usize, FnInit>(at(1)?),
                slots: std::mem::transmute::<usize, FnSlots>(at(4)?),
                open: std::mem::transmute::<usize, FnOpen>(at(12)?),
                close: std::mem::transmute::<usize, FnClose>(at(13)?),
                login: std::mem::transmute::<usize, FnLogin>(at(18)?),
                logout: std::mem::transmute::<usize, FnClose>(at(19)?),
                attrs: std::mem::transmute::<usize, FnAttrs>(at(24)?),
                find_init: std::mem::transmute::<usize, FnFindInit>(at(26)?),
                find: std::mem::transmute::<usize, FnFind>(at(27)?),
                find_final: std::mem::transmute::<usize, FnClose>(at(28)?),
                sign_init: std::mem::transmute::<usize, FnSignInit>(at(42)?),
                sign: std::mem::transmute::<usize, FnSign>(at(43)?),
            })
        }
    }
}

fn check(rv: Rv, what: &str) -> Result<(), String> {
    match rv {
        CKR_OK => Ok(()),
        0xa0 => Err("PIN".into()),
        0xa4 => Err("the token's PIN is locked".into()),
        _ => Err(format!("{what}: PKCS #11 error 0x{rv:x}")),
    }
}

/// A session with the module: initialised, and finalised again when it was this one that initialised it.
struct Token {
    m: Module,
    own: bool,
}

impl Token {
    fn new(m: Module) -> Result<Token, String> {
        let rv = unsafe { (m.initialize)(std::ptr::null_mut()) };
        if rv != CKR_CRYPTOKI_ALREADY_INITIALIZED {
            check(rv, "starting the module")?;
        }
        Ok(Token { m, own: rv == CKR_OK })
    }

    fn slots(&self) -> Result<Vec<Ulong>, String> {
        let mut n: Ulong = 0;
        check(unsafe { (self.m.slots)(1, std::ptr::null_mut(), &mut n) }, "slots")?;
        let mut out = vec![0 as Ulong; n as usize];
        check(unsafe { (self.m.slots)(1, out.as_mut_ptr(), &mut n) }, "slots")?;
        out.truncate(n as usize);
        Ok(out)
    }

    fn session(&self, slot: Ulong, pin: &str) -> Result<Session<'_>, String> {
        let mut h: Ulong = 0;
        check(unsafe { (self.m.open)(slot, CKF_SERIAL_SESSION, std::ptr::null_mut(), std::ptr::null_mut(), &mut h) }, "opening the token")?;
        let mut s = Session { t: self, h, logged: false };
        if pin.is_empty() {
            return Ok(s);
        }
        let rv = unsafe { (self.m.login)(h, CKU_USER, pin.as_ptr(), pin.len() as Ulong) };
        if rv != CKR_USER_ALREADY_LOGGED_IN {
            check(rv, "PIN")?;
        }
        s.logged = rv == CKR_OK;
        Ok(s)
    }
}

impl Drop for Token {
    fn drop(&mut self) {
        if self.own {
            unsafe { (self.m.finalize)(std::ptr::null_mut()) };
        }
    }
}

struct Session<'a> {
    t: &'a Token,
    h: Ulong,
    logged: bool,
}

impl Session<'_> {
    fn find(&self, class: Ulong, id: Option<&[u8]>) -> Result<Vec<Ulong>, String> {
        let mut class_v = class;
        let mut want = vec![Attribute { kind: CKA_CLASS, value: (&mut class_v as *mut Ulong).cast(), len: std::mem::size_of::<Ulong>() as Ulong }];
        if let Some(id) = id {
            want.push(Attribute { kind: CKA_ID, value: id.as_ptr() as *mut c_void, len: id.len() as Ulong });
        }
        let m = &self.t.m;
        check(unsafe { (m.find_init)(self.h, want.as_mut_ptr(), want.len() as Ulong) }, "finding objects")?;
        let mut out = Vec::new();
        loop {
            let mut batch = [0 as Ulong; 16];
            let mut n: Ulong = 0;
            let rv = unsafe { (m.find)(self.h, batch.as_mut_ptr(), 16, &mut n) };
            if rv != CKR_OK || n == 0 {
                break;
            }
            out.extend_from_slice(&batch[..n as usize]);
        }
        unsafe { (m.find_final)(self.h) };
        Ok(out)
    }

    fn attr(&self, object: Ulong, kind: Ulong) -> Option<Vec<u8>> {
        let mut a = Attribute { kind, value: std::ptr::null_mut(), len: 0 };
        if unsafe { (self.t.m.attrs)(self.h, object, &mut a, 1) } != CKR_OK {
            return None;
        }
        let len = a.len;
        if len == Ulong::MAX {
            return None;
        }
        let mut buf = vec![0u8; len as usize];
        a.value = buf.as_mut_ptr().cast();
        (unsafe { (self.t.m.attrs)(self.h, object, &mut a, 1) } == CKR_OK).then_some(buf)
    }
}

impl Drop for Session<'_> {
    fn drop(&mut self) {
        unsafe {
            if self.logged {
                (self.t.m.logout)(self.h);
            }
            (self.t.m.close)(self.h);
        }
    }
}

fn hex(data: &[u8]) -> String {
    data.iter().map(|b| format!("{b:02x}")).collect()
}

/// The certificates on the module's tokens: `{ store: "pkcs11:<library>", handle: "<slot>:<id hex>", cert }`.
pub fn list_with(m: Module, library: &str, pin: &str) -> Result<Vec<Value>, String> {
    let token = Token::new(m)?;
    let mut out = Vec::new();
    for slot in token.slots()? {
        let Ok(s) = token.session(slot, pin) else { continue };
        for cert in s.find(CKO_CERTIFICATE, None)? {
            let (Some(der), Some(id)) = (s.attr(cert, CKA_VALUE), s.attr(cert, CKA_ID)) else { continue };
            // Logged in, the private keys show: a certificate without one cannot sign.
            if s.logged && s.find(CKO_PRIVATE_KEY, Some(&id))?.is_empty() {
                continue;
            }
            out.push(json!({ "store": format!("pkcs11:{library}"), "handle": format!("{slot}:{}", hex(&id)), "cert": base64::engine::general_purpose::STANDARD.encode(&der), "chain": [] }));
        }
    }
    Ok(out)
}

/// A signature over the SHA-256 `hash` with the token's key whose slot and CKA_ID `handle` names.
pub fn sign_with(m: Module, handle: &str, pin: &str, hash: &[u8; 32], rsa: bool) -> Result<Vec<u8>, String> {
    let (slot, id) = handle.split_once(':').ok_or("the key's handle is not valid")?;
    let slot: Ulong = slot.parse().map_err(|_| "the key's slot is not valid")?;
    let id: Vec<u8> = (0..id.len() / 2).filter_map(|i| u8::from_str_radix(id.get(i * 2..i * 2 + 2)?, 16).ok()).collect();
    let token = Token::new(m)?;
    let s = token.session(slot, pin)?;
    let key = *s.find(CKO_PRIVATE_KEY, Some(&id))?.first().ok_or("the token has no such key (or the PIN is needed)")?;
    let data: Vec<u8> = if rsa { SHA256_INFO.iter().chain(hash.iter()).copied().collect() } else { hash.to_vec() };
    let mut mech = Mechanism { kind: if rsa { CKM_RSA_PKCS } else { CKM_ECDSA }, param: std::ptr::null_mut(), len: 0 };
    check(unsafe { (m.sign_init)(s.h, &mut mech, key) }, "signing")?;
    let mut len: Ulong = 0;
    check(unsafe { (m.sign)(s.h, data.as_ptr(), data.len() as Ulong, std::ptr::null_mut(), &mut len) }, "signing")?;
    let mut sig = vec![0u8; len as usize];
    check(unsafe { (m.sign)(s.h, data.as_ptr(), data.len() as Ulong, sig.as_mut_ptr(), &mut len) }, "signing")?;
    sig.truncate(len as usize);
    Ok(sig)
}

/// The module at `library`, kept loaded for the rest of the run (tokens dislike being unloaded mid-session).
fn load(library: &str) -> Result<Module, String> {
    use std::collections::HashMap;
    use std::sync::Mutex;
    static LOADED: Mutex<Option<HashMap<String, (libloading::Library, usize)>>> = Mutex::new(None);
    let mut all = LOADED.lock().map_err(|_| "the module list is unusable")?;
    let all = all.get_or_insert_with(HashMap::new);
    if !all.contains_key(library) {
        let lib = unsafe { libloading::Library::new(library) }.map_err(|e| format!("the PKCS #11 module: {e}"))?;
        let mut list: *const u8 = std::ptr::null();
        unsafe {
            let get: libloading::Symbol<unsafe extern "C" fn(*mut *const u8) -> Rv> = lib.get(b"C_GetFunctionList\0").map_err(|_| "not a PKCS #11 module (no C_GetFunctionList)")?;
            check(get(&mut list), "the module's functions")?;
        }
        all.insert(library.to_string(), (lib, list as usize));
    }
    unsafe { Module::from_list(all[library].1 as *const u8) }
}

pub fn list(library: &str, pin: &str) -> Result<Vec<Value>, String> {
    list_with(load(library)?, library, pin)
}

pub fn sign(library: &str, handle: &str, pin: &str, hash: &[u8; 32], rsa: bool) -> Result<Vec<u8>, String> {
    sign_with(load(library)?, handle, pin, hash, rsa)
}

#[cfg(test)]
mod tests {
    //! A token made of functions here, laid out as a module lays out its CK_FUNCTION_LIST.
    use super::*;
    use std::sync::Mutex;

    static SIGNED: Mutex<Vec<u8>> = Mutex::new(Vec::new());
    static PIN_SEEN: Mutex<String> = Mutex::new(String::new());
    const CERT: &[u8] = b"\x30\x03\x02\x01\x07";
    const ID: &[u8] = b"\x0a\x0b";

    unsafe extern "C" fn ok(_: *mut c_void) -> Rv { CKR_OK }
    unsafe extern "C" fn slots(_: u8, list: *mut Ulong, n: *mut Ulong) -> Rv {
        unsafe {
            if !list.is_null() { *list = 5; }
            *n = 1;
        }
        CKR_OK
    }
    unsafe extern "C" fn open(slot: Ulong, _: Ulong, _: *mut c_void, _: *mut c_void, h: *mut Ulong) -> Rv {
        unsafe { *h = 100 + slot };
        CKR_OK
    }
    unsafe extern "C" fn close(_: Ulong) -> Rv { CKR_OK }
    unsafe extern "C" fn login(_: Ulong, _: Ulong, pin: *const u8, len: Ulong) -> Rv {
        let pin = String::from_utf8_lossy(unsafe { std::slice::from_raw_parts(pin, len as usize) }).to_string();
        let good = pin == "1234";
        *PIN_SEEN.lock().unwrap() = pin;
        if good { CKR_OK } else { 0xa0 }
    }
    static FOUND: Mutex<Vec<Ulong>> = Mutex::new(Vec::new());
    unsafe extern "C" fn find_init(_: Ulong, attrs: *mut Attribute, n: Ulong) -> Rv {
        let attrs = unsafe { std::slice::from_raw_parts(attrs, n as usize) };
        let class = unsafe { *(attrs[0].value as *const Ulong) };
        let id_ok = attrs.get(1).is_none_or(|a| unsafe { std::slice::from_raw_parts(a.value as *const u8, a.len as usize) } == ID);
        *FOUND.lock().unwrap() = match class { CKO_CERTIFICATE => vec![1], CKO_PRIVATE_KEY if id_ok => vec![2], _ => vec![] };
        CKR_OK
    }
    unsafe extern "C" fn find(_: Ulong, out: *mut Ulong, _: Ulong, n: *mut Ulong) -> Rv {
        let list = std::mem::take(&mut *FOUND.lock().unwrap());
        unsafe {
            for (i, o) in list.iter().enumerate() { *out.add(i) = *o; }
            *n = list.len() as Ulong;
        }
        CKR_OK
    }
    unsafe extern "C" fn attrs(_: Ulong, object: Ulong, a: *mut Attribute, _: Ulong) -> Rv {
        let a = unsafe { &mut *a };
        let data = match (object, a.kind) { (1, CKA_VALUE) => CERT, (1, CKA_ID) => ID, _ => return 0x12 };
        if !a.value.is_null() {
            unsafe { std::ptr::copy_nonoverlapping(data.as_ptr(), a.value as *mut u8, data.len()) };
        }
        a.len = data.len() as Ulong;
        CKR_OK
    }
    unsafe extern "C" fn sign_init(_: Ulong, m: *mut Mechanism, key: Ulong) -> Rv {
        let kind = unsafe { (*m).kind };
        if key == 2 && (kind == CKM_RSA_PKCS || kind == CKM_ECDSA) { CKR_OK } else { 0x70 }
    }
    unsafe extern "C" fn sign(_: Ulong, data: *const u8, len: Ulong, out: *mut u8, out_len: *mut Ulong) -> Rv {
        unsafe {
            if !out.is_null() {
                *SIGNED.lock().unwrap() = std::slice::from_raw_parts(data, len as usize).to_vec();
                std::ptr::write_bytes(out, 0x5a, 64);
            }
            *out_len = 64;
        }
        CKR_OK
    }

    fn module() -> Module {
        let none = 0usize;
        let mut fns = [none; 68];
        fns[0] = ok as *const () as usize;
        fns[1] = ok as *const () as usize;
        fns[4] = slots as *const () as usize;
        fns[12] = open as *const () as usize;
        fns[13] = close as *const () as usize;
        fns[14] = close as *const () as usize;
        fns[18] = login as *const () as usize;
        fns[19] = close as *const () as usize;
        fns[24] = attrs as *const () as usize;
        fns[26] = find_init as *const () as usize;
        fns[27] = find as *const () as usize;
        fns[28] = close as *const () as usize;
        fns[42] = sign_init as *const () as usize;
        fns[43] = sign as *const () as usize;
        let start = if cfg!(windows) { 2 } else { std::mem::align_of::<usize>() };
        let mut bytes = vec![0u8; start + fns.len() * 8];
        bytes[0] = 2;
        bytes[1] = 40;
        for (i, f) in fns.iter().enumerate() {
            bytes[start + i * 8..start + i * 8 + 8].copy_from_slice(&f.to_ne_bytes());
        }
        let leaked: &'static [u8] = Box::leak(bytes.into_boxed_slice());
        unsafe { Module::from_list(leaked.as_ptr()) }.unwrap()
    }

    #[test]
    fn lists_and_signs_on_a_token() {
        let m = module();
        let items = list_with(m, "token.dll", "1234").unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["handle"], "5:0a0b");
        assert_eq!(items[0]["store"], "pkcs11:token.dll");
        assert_eq!(base64::engine::general_purpose::STANDARD.decode(items[0]["cert"].as_str().unwrap()).unwrap(), CERT);
        assert_eq!(*PIN_SEEN.lock().unwrap(), "1234");

        let hash = [7u8; 32];
        let sig = sign_with(m, "5:0a0b", "1234", &hash, true).unwrap();
        assert_eq!(sig, vec![0x5a; 64]);
        let signed = SIGNED.lock().unwrap().clone();
        assert_eq!(&signed[..19], &SHA256_INFO, "RSA signs the DigestInfo");
        assert_eq!(&signed[19..], &hash);
        sign_with(m, "5:0a0b", "1234", &hash, false).unwrap();
        assert_eq!(*SIGNED.lock().unwrap(), hash.to_vec(), "ECDSA signs the bare hash");
        assert_eq!(sign_with(m, "5:0a0b", "0000", &hash, true).unwrap_err(), "PIN");
        assert!(sign_with(m, "5:ffff", "1234", &hash, true).is_err(), "a key that is not there signed");
    }
}
