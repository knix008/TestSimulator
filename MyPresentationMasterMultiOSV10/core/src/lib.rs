//! myspeech-core: the document core of MySpeechMaster.
//!
//! * `.myspeech` pack / unpack (zip with `mimetype`, `document.json`, `media/<id>`)
//! * PPTX (OOXML PresentationML) export and import
//!
//! Everything goes in and out as a *bundle* (see [`bundle`]): the document JSON plus media.
//! The same code is linked into the desktop app and compiled to wasm32 (raw C ABI below).

pub mod bundle;
pub mod cfb;
pub mod offcrypto;
mod json;
mod odfcrypt;
mod odp;
mod open;
mod ppt;
mod ppt_anim; // package limits: .ppt transitions and animations
mod ppt_pp10; // package limits: .ppt animations (writing the PP10 time-node tree)
mod ppt_write; // package designfile: PowerPoint 97-2003 writer
mod xlsx;
mod pack;
#[doc(hidden)]
pub mod png;
mod pptx;
pub use pptx::ole; // package dnd: OLE Package embeddings (tests, desktop)
pub use pptx::vba; // package macros: vbaProject.bin (tests)
pub use pptx::tblstyles; // package tables: table style definitions (tests)
pub mod xml;
pub mod zip;

pub use bundle::{Bundle, MediaEntry};

/// Runs `f`, turning a panic into an error (native builds; wasm32 aborts on panic anyway).
fn guarded<F: FnOnce() -> Result<Vec<u8>, String>>(what: &str, f: F) -> Result<Vec<u8>, String> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(r) => r,
        Err(e) => {
            let msg = e
                .downcast_ref::<&str>()
                .map(|s| s.to_string())
                .or_else(|| e.downcast_ref::<String>().cloned())
                .unwrap_or_else(|| "unknown".into());
            Err(format!("{what}: internal error ({msg})"))
        }
    }
}

/// Bundle → `.myspeech` zip.
pub fn pack_document(bundle: &[u8]) -> Result<Vec<u8>, String> {
    guarded("pack", || pack::pack(&bundle::decode(bundle)?))
}

/// `.myspeech` zip → bundle.
pub fn unpack_document(zip: &[u8]) -> Result<Vec<u8>, String> {
    guarded("unpack", || Ok(bundle::encode(&pack::unpack(zip)?)))
}

/// Bundle → `.pptx`.
pub fn export_pptx(bundle: &[u8]) -> Result<Vec<u8>, String> {
    guarded("export_pptx", || pptx::export::export(&bundle::decode(bundle)?))
}

/// `.pptx` → bundle.
pub fn import_pptx(pptx: &[u8]) -> Result<Vec<u8>, String> {
    guarded("import_pptx", || Ok(bundle::encode(&pptx::import::import(pptx)?)))
}

/// What a file is, by content: `myspeech`, `pptx` (also .ppsx / .potx), `odp`, `encrypted`
/// (password-protected OOXML), `ppt` (PowerPoint 97-2003) or `unknown`.
pub fn detect_format(data: &[u8]) -> &'static str {
    open::detect(data)
}

/// Any supported presentation → bundle. `password` opens protected files; a protected file
/// without (or with a wrong) password fails with `E_PASSWORD_REQUIRED` / `E_PASSWORD_WRONG`.
/// The document JSON carries `_source: { format, encrypted, slideshow, template }`.
pub fn open_document(data: &[u8], password: Option<&str>) -> Result<Vec<u8>, String> {
    guarded("open", || Ok(bundle::encode(&open::open(data, password)?)))
}

/// Bundle → file bytes. `format`: `pptx` | `ppsx` | `potx` | `odp` | `myspeech`. A non-empty
/// `password` encrypts OOXML formats (Agile Encryption); `seed` feeds the key generator.
pub fn export_document(bundle: &[u8], format: &str, password: Option<&str>, seed: &[u8]) -> Result<Vec<u8>, String> {
    guarded("export", || open::export(&bundle::decode(bundle)?, format, password, seed))
}

/// `u32 optsLen | opts JSON | payload` (ops 5 and 6).
fn split_opts(input: &[u8]) -> Result<(serde_json::Value, &[u8]), String> {
    if input.len() < 4 {
        return Err("missing options".into());
    }
    let n = u32::from_le_bytes([input[0], input[1], input[2], input[3]]) as usize;
    let o = input.get(4..4 + n).ok_or("options are truncated")?;
    let v: serde_json::Value = if n == 0 { serde_json::Value::Null } else { serde_json::from_slice(o).map_err(|e| format!("options: {e}"))? };
    Ok((v, &input[4 + n..]))
}

/// Dispatch by op code (the wasm ABI numbering): 1 pack, 2 unpack, 3 export_pptx, 4 import_pptx,
/// 5 open (opts `{ password }`), 6 export (opts `{ format, password, seed }` — seed hex),
/// 7 detect (→ UTF-8 format name), 8 chart template write, 9 chart template read (package charts).
pub fn call(op: u32, input: &[u8]) -> Result<Vec<u8>, String> {
    match op {
        1 => pack_document(input),
        2 => unpack_document(input),
        3 => export_pptx(input),
        4 => import_pptx(input),
        5 => {
            let (o, data) = split_opts(input)?;
            open_document(data, o.get("password").and_then(|p| p.as_str()))
        }
        6 => {
            let (o, data) = split_opts(input)?;
            let seed = o.get("seed").and_then(|s| s.as_str()).map(open::hex_bytes).unwrap_or_default();
            export_document(data, o.get("format").and_then(|f| f.as_str()).unwrap_or("pptx"), o.get("password").and_then(|p| p.as_str()), &seed)
        }
        7 => Ok(detect_format(input).as_bytes().to_vec()),
        // package charts: chart templates — 8 chart JSON `{ chart, template }` → .crtx, 9 .crtx → `{ chart, template }` JSON
        8 => {
            let v: serde_json::Value = serde_json::from_slice(input).map_err(|e| e.to_string())?;
            let t = v.get("template").filter(|t| !t.is_null());
            pptx::crtx::write(v.get("chart").unwrap_or(&serde_json::Value::Null), t)
        }
        9 => pptx::crtx::read(input).map(|v| v.to_string().into_bytes()),
        _ => Err(format!("unknown op {op}")),
    }
}

// ---------------------------------------------------------------------------------------------
// Raw C ABI (used by the wasm build; harmless in native builds).

/// Allocates `len` bytes (at least 1) and returns the pointer.
#[no_mangle]
pub extern "C" fn ms_alloc(len: usize) -> *mut u8 {
    let layout = std::alloc::Layout::from_size_align(len.max(1), 8).expect("layout");
    unsafe { std::alloc::alloc(layout) }
}

/// Frees memory returned by `ms_alloc` / `ms_call`.
///
/// # Safety
/// `ptr` must come from `ms_alloc(len)` or be a `ms_call` result with `len = 8 + payload`.
#[no_mangle]
pub unsafe extern "C" fn ms_free(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    let layout = std::alloc::Layout::from_size_align(len.max(1), 8).expect("layout");
    std::alloc::dealloc(ptr, layout);
}

/// Runs `op` on `len` bytes at `ptr` (the caller keeps ownership of the input).
/// Returns a buffer `u32 status | u32 len | bytes` (little endian) to free with `ms_free(p, 8 + len)`.
///
/// # Safety
/// `ptr..ptr+len` must be readable memory.
#[no_mangle]
pub unsafe extern "C" fn ms_call(op: u32, ptr: *const u8, len: usize) -> *mut u8 {
    let input: &[u8] = if len == 0 || ptr.is_null() { &[] } else { std::slice::from_raw_parts(ptr, len) };
    let (status, payload) = match call(op, input) {
        Ok(v) => (0u32, v),
        Err(e) => (1u32, e.into_bytes()),
    };
    let total = 8 + payload.len();
    let out = ms_alloc(total);
    if out.is_null() {
        return out;
    }
    let dst = std::slice::from_raw_parts_mut(out, total);
    dst[0..4].copy_from_slice(&status.to_le_bytes());
    dst[4..8].copy_from_slice(&(payload.len() as u32).to_le_bytes());
    dst[8..].copy_from_slice(&payload);
    out
}
