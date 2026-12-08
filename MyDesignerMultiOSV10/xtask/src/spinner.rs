//! The spinner under the live lines: what is going on between results (building, starting …).
//! Only in a terminal; it hides itself while a line is printed.
use std::io::{IsTerminal, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

struct State {
    text: String,
    since: Instant,
    shown: bool,
}

static STATE: Mutex<Option<State>> = Mutex::new(None);
static STARTED: AtomicBool = AtomicBool::new(false);
static PAUSED: AtomicBool = AtomicBool::new(false);

/// Shows `text` with a turning wheel and the time since it started.
pub fn spin(text: &str) {
    if !std::io::stdout().is_terminal() {
        return;
    }
    {
        let mut s = STATE.lock().unwrap();
        match s.as_mut() {
            Some(st) => st.text = text.to_string(),
            None => *s = Some(State { text: text.to_string(), since: Instant::now(), shown: false }),
        }
    }
    if !STARTED.swap(true, Ordering::SeqCst) {
        std::thread::spawn(|| {
            let frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
            let mut i = 0;
            loop {
                std::thread::sleep(Duration::from_millis(90));
                if PAUSED.load(Ordering::SeqCst) {
                    continue;
                }
                let mut s = STATE.lock().unwrap();
                if let Some(st) = s.as_mut() {
                    let ms = st.since.elapsed().as_secs_f64() * 1000.0;
                    print!("\r\x1b[2K  {} {} {}", crate::report::c::cyan(&frames[i % frames.len()].to_string()), crate::report::c::dim(&st.text), crate::report::c::gray(&crate::report::format_ms(ms)));
                    let _ = std::io::stdout().flush();
                    st.shown = true;
                    i += 1;
                }
            }
        });
    }
}

fn clear(s: &mut Option<State>) {
    if let Some(st) = s.as_mut() {
        if st.shown {
            print!("\r\x1b[2K");
            let _ = std::io::stdout().flush();
            st.shown = false;
        }
    }
}

/// Stops the spinner.
pub fn stop() {
    let mut s = STATE.lock().unwrap();
    clear(&mut s);
    *s = None;
}

/// Hides it for a moment (a line is being printed).
pub fn pause() {
    PAUSED.store(true, Ordering::SeqCst);
    let mut s = STATE.lock().unwrap();
    clear(&mut s);
}

pub fn resume() {
    PAUSED.store(false, Ordering::SeqCst);
}
