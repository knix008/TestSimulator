//! How far a long calculation has come, for whoever listens. Without a listener it costs nothing.
use std::sync::OnceLock;

static LISTENER: OnceLock<fn(f64)> = OnceLock::new();

pub fn listen(f: fn(f64)) {
    let _ = LISTENER.set(f);
}
/// `done` of `all`; at most a hundred calls reach the listener.
pub fn tell(done: usize, all: usize) {
    if let Some(f) = LISTENER.get() {
        if all > 0 && done * 100 / all != (done + 1) * 100 / all {
            f(done as f64 / all as f64);
        }
    }
}
