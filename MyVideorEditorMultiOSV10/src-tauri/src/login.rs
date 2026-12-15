//! Signing in to a web service in the system's browser: the service sends the browser back to an
//! address on this computer, which is read here. Only this computer can reach it, and only once.
use crate::tr;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

fn waiting() -> MutexGuard<'static, HashMap<u16, TcpListener>> {
    static WAITING: OnceLock<Mutex<HashMap<u16, TcpListener>>> = OnceLock::new();
    WAITING.get_or_init(Mutex::default).lock().unwrap_or_else(|e| e.into_inner())
}

/// Opens the address and returns its port.
pub fn open() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    waiting().insert(port, listener);
    Ok(port)
}

pub fn stop(port: u16) {
    waiting().remove(&port);
}

/// The question part of the address a browser asked for ("" when there is none).
fn asked(stream: &TcpStream) -> Option<String> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    // All of it is read (closing with something unread would break the line before the reply is seen).
    let mut lines = BufReader::new(std::io::Read::take(stream, 1 << 16)).lines();
    let line = lines.next()?.ok()?;
    while lines.next().is_some_and(|l| l.is_ok_and(|l| !l.is_empty())) {}
    let target = line.strip_prefix("GET ")?.split(' ').next()?;
    Some(target.split_once('?').map(|(_, query)| query.to_string()).unwrap_or_default())
}

fn reply(stream: &mut TcpStream, status: &str, text: &str) {
    let page = format!("<!DOCTYPE html><meta charset=\"utf-8\"><title>MyVideoEditor</title><p style=\"font:16px system-ui;margin:3em;text-align:center\">{text}</p>");
    let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len());
}

/// Waits for the service's answer: the query it came with. Other requests (an icon) are turned away.
pub fn wait(port: u16, limit: Duration) -> Result<String, String> {
    let until = Instant::now() + limit;
    loop {
        // Looked up again every time, so that `stop` ends the wait.
        let next = match waiting().get(&port) {
            Some(listener) => listener.accept(),
            None => return Err("cancelled".into()),
        };
        if let Ok((mut stream, _)) = next {
            match asked(&stream) {
                Some(query) if query.split('&').any(|p| p.starts_with("code=") || p.starts_with("error=")) => {
                    reply(&mut stream, "200 OK", &tr!("MyVideoEditor로 돌아가세요. 이 창은 닫아도 됩니다.", "Go back to MyVideoEditor. You can close this window."));
                    stop(port);
                    return Ok(query);
                }
                _ => reply(&mut stream, "404 Not Found", ""),
            }
            continue;
        }
        if Instant::now() > until {
            stop(port);
            return Err(tr!("로그인을 기다리다 시간이 지났습니다", "Signing in took too long"));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn ask(port: u16, target: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(stream, "GET {target} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        let mut text = String::new();
        let _ = stream.read_to_string(&mut text);
        text
    }

    #[test]
    fn the_answer_of_the_service_is_read_once() {
        let port = open().unwrap();
        let waiting = std::thread::spawn(move || wait(port, Duration::from_secs(10)));
        assert!(ask(port, "/favicon.ico").starts_with("HTTP/1.1 404"));
        assert!(ask(port, "/?state=s1&code=a%2Fb").starts_with("HTTP/1.1 200"));
        assert_eq!(waiting.join().unwrap().unwrap(), "state=s1&code=a%2Fb");
        assert!(TcpStream::connect(("127.0.0.1", port)).is_err());
    }

    #[test]
    fn waiting_ends_when_the_user_stops_or_time_is_up() {
        let port = open().unwrap();
        let waiting = std::thread::spawn(move || wait(port, Duration::from_secs(10)));
        std::thread::sleep(Duration::from_millis(50));
        stop(port);
        assert_eq!(waiting.join().unwrap().unwrap_err(), "cancelled");
        let port = open().unwrap();
        assert!(wait(port, Duration::ZERO).is_err());
    }
}
