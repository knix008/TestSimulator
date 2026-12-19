//! speechcore for the browser; src/extras/speechworker.js runs it in a worker of its own.
//!   sw_alloc(len) -> ptr          reserve `len` bytes (aligned for floating-point samples)
//!   sw_free(ptr, len)             give them back
//!   sw_load(ptr, len) -> 0 | 1    read a model file
//!   sw_start(ptr, len) -> 0 | 1   begin a dictation: options as JSON (speechcore::Options)
//!   sw_push(ptr, count, rate)     sound: `count` samples of one channel
//!   sw_finish()                   no more sound
//!   sw_step() -> 1 | 0            do one piece of work; 0 when there is nothing to do now
//!   sw_take() -> ptr              the events since the last call (or the last error) as JSON
//!   sw_taken() -> len             and their length; valid until the next call of sw_take
//! One model and one dictation at a time: the worker is the only caller.

use speechcore::{Event, Model, Options, Resampler, Session};
use std::cell::RefCell;

#[derive(Default)]
struct State {
    model: Option<Model>,
    session: Option<Session>,
    resampler: Option<(u32, Resampler)>,
    events: Vec<Event>,
    error: Option<String>,
    out: Vec<u8>,
}

thread_local! {
    static STATE: RefCell<State> = RefCell::new(State::default());
}

fn with<T>(f: impl FnOnce(&mut State) -> T) -> T {
    STATE.with(|s| f(&mut s.borrow_mut()))
}

fn report(result: Result<(), String>) -> u32 {
    let failed = result.is_err();
    with(|s| s.error = result.err());
    failed as u32
}

#[no_mangle]
pub extern "C" fn sw_alloc(len: usize) -> *mut u8 {
    // Boxed u64s: samples need their alignment.
    Box::into_raw(vec![0u64; len.div_ceil(8).max(1)].into_boxed_slice()) as *mut u8
}

/// # Safety
/// `ptr` must come from `sw_alloc(len)`.
#[no_mangle]
pub unsafe extern "C" fn sw_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr as *mut u64, len.div_ceil(8).max(1))));
    }
}

/// # Safety
/// `ptr` must point at `len` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn sw_load(ptr: *const u8, len: usize) -> u32 {
    let data = std::slice::from_raw_parts(ptr, len);
    with(|s| {
        s.session = None;
        s.model = None;
    });
    report(Model::read(data).map(|m| with(|s| s.model = Some(m))))
}

/// # Safety
/// `ptr` must point at `len` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn sw_start(ptr: *const u8, len: usize) -> u32 {
    let options: Result<Options, String> = serde_json::from_slice(std::slice::from_raw_parts(ptr, len)).map_err(|e| e.to_string());
    report(options.and_then(|options| {
        with(|s| {
            let model = s.model.as_ref().ok_or("no speech model is loaded")?;
            s.session = Some(Session::new(model, options));
            s.resampler = None;
            s.events.clear();
            Ok(())
        })
    }))
}

/// # Safety
/// `ptr` must point at `count` floating-point samples.
#[no_mangle]
pub unsafe extern "C" fn sw_push(ptr: *const f32, count: usize, rate: u32) {
    let sound = std::slice::from_raw_parts(ptr, count);
    with(|s| {
        if s.resampler.as_ref().is_none_or(|(r, _)| *r != rate) {
            s.resampler = Some((rate, Resampler::new(rate)));
        }
        let sound = match &mut s.resampler {
            Some((_, r)) => r.run(sound),
            None => return,
        };
        let event = s.session.as_mut().and_then(|x| x.push(&sound));
        s.events.extend(event);
    });
}

#[no_mangle]
pub extern "C" fn sw_finish() {
    with(|s| {
        if let Some(x) = s.session.as_mut() {
            x.finish();
        }
    });
}

#[no_mangle]
pub extern "C" fn sw_step() -> u32 {
    with(|s| {
        let (Some(model), Some(session)) = (&s.model, &mut s.session) else { return 0 };
        let event = session.step(model);
        let more = session.busy() || event.is_some();
        s.events.extend(event);
        more as u32
    })
}

#[no_mangle]
pub extern "C" fn sw_take() -> *const u8 {
    with(|s| {
        let events = std::mem::take(&mut s.events);
        s.out = match s.error.take() {
            Some(error) => serde_json::json!({ "error": error }).to_string().into_bytes(),
            None => serde_json::to_vec(&events).unwrap_or_default(),
        };
        s.out.as_ptr()
    })
}

#[no_mangle]
pub extern "C" fn sw_taken() -> usize {
    with(|s| s.out.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn taken() -> String {
        let p = sw_take();
        String::from_utf8(unsafe { std::slice::from_raw_parts(p, sw_taken()) }.to_vec()).unwrap()
    }

    #[test]
    fn errors_come_back_as_json() {
        unsafe {
            let p = sw_alloc(5);
            assert_eq!(p as usize % 8, 0);
            assert_eq!(sw_load(p, 5), 1);
            sw_free(p, 5);
            assert!(taken().starts_with("{\"error\""));
            let options = b"{}";
            assert_eq!(sw_start(options.as_ptr(), options.len()), 1);
            assert!(taken().contains("no speech model"));
            assert_eq!(sw_step(), 0);
            assert_eq!(taken(), "[]");
        }
    }
}
