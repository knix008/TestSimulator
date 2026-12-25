use std::time::{SystemTime, UNIX_EPOCH};

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).expect("the system's random numbers");
    b
}

pub fn random_id() -> String {
    random_bytes::<12>().iter().map(|b| format!("{b:02x}")).collect()
}

/// The name of this computer.
pub fn computer() -> String {
    static NAME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    NAME.get_or_init(|| std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).ok().filter(|n| !n.is_empty()).or_else(|| std::fs::read_to_string("/etc/hostname").ok()).or_else(|| run("hostname", &[], 5)).map(|n| clip(n.trim(), 100)).filter(|n| !n.is_empty()).unwrap_or_else(|| "localhost".into())).clone()
}

/// At most `max` characters, with a mark when something was left out.
pub fn clip(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((at, _)) => format!("{}…", &text[..at]),
        None => text.to_string(),
    }
}

/// A secret in evidence: enough to find it again, too little to use it.
pub fn mask(secret: &str) -> String {
    let n = secret.chars().count();
    let show = if n >= 16 { 4 } else { usize::from(n >= 8) * 2 };
    let head: String = secret.chars().take(show).collect();
    format!("{head}{}", "*".repeat((n - show).min(12)))
}

/// "a%40b" → "a@b".
pub fn unescape(text: &str) -> String {
    let b = text.as_bytes();
    let (mut out, mut i) = (Vec::with_capacity(b.len()), 0);
    while i < b.len() {
        match b.get(i + 1..i + 3).filter(|_| b[i] == b'%').and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok()) {
            Some(c) => { out.push(c); i += 3 }
            None => { out.push(b[i]); i += 1 }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// A program run without a window, its output as text; None when it is missing, fails or takes too long.
pub fn run(program: &str, args: &[&str], seconds: u64) -> Option<String> {
    talk(program, args, "", &[], seconds).map(|r| r.1)
}
/// The same with something to say to it: whether it went well, its output and its complaints.
pub fn talk(program: &str, args: &[&str], input: &str, env: &[(&str, &str)], seconds: u64) -> Option<(bool, String, String)> {
    use std::io::{Read, Write};
    use std::process::{Command, Stdio};
    let mut c = Command::new(program);
    c.args(args).envs(env.iter().copied()).stdin(if input.is_empty() { Stdio::null() } else { Stdio::piped() }).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    let mut child = c.spawn().ok()?;
    if let Some(mut i) = child.stdin.take() {
        let text = input.to_string();
        std::thread::spawn(move || { let _ = i.write_all(text.as_bytes()); });
    }
    let all = |mut r: Box<dyn Read + Send>| std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = r.read_to_end(&mut b);
        b
    });
    let (out, said) = (all(Box::new(child.stdout.take()?)), all(Box::new(child.stderr.take()?)));
    let end = std::time::Instant::now() + std::time::Duration::from_secs(seconds);
    let fine = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s.success(),
            Ok(None) if std::time::Instant::now() < end => std::thread::sleep(std::time::Duration::from_millis(40)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    let text = |t: std::thread::JoinHandle<Vec<u8>>| t.join().ok().map(|b| String::from_utf8_lossy(&b).into_owned());
    Some((fine, text(out)?, text(said)?))
}
