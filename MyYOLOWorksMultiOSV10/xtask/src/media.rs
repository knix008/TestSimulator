//! Video sources for the Video view's tests (test/e2e/media-server.mjs asks for one with the host call
//! "media"), on 127.0.0.1:
//!   /mjpeg      an IP camera's MJPEG stream (the sample pictures, ten a second, until the reader goes away)
//!   /snap.jpg   a camera's still picture
//!   /page.html  something that is not video at all
//! `?cors=1` adds Access-Control-Allow-Origin (a camera that lets other pages read it).
use crate::util;
use anyhow::Result;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::time::Duration;

fn handle(mut stream: TcpStream, pictures: &[Vec<u8>]) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut line = String::new();
    reader.read_line(&mut line)?;
    loop {
        let mut header = String::new();
        if reader.read_line(&mut header)? == 0 || header.trim().is_empty() {
            break;
        }
    }
    let target = line.split_whitespace().nth(1).unwrap_or("/");
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let cors = if query.split('&').any(|p| p == "cors=1") { "Access-Control-Allow-Origin: *\r\n" } else { "" };
    match path {
        "/mjpeg" => {
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=cam\r\nCache-Control: no-store\r\nConnection: close\r\n{cors}\r\n")?;
            for n in 0.. {
                let frame = &pictures[n % pictures.len()];
                write!(stream, "--cam\r\nContent-Type: image/jpeg\r\nContent-Length: {}\r\n\r\n", frame.len())?;
                stream.write_all(frame)?;
                stream.write_all(b"\r\n")?;
                stream.flush()?;
                std::thread::sleep(Duration::from_millis(100));
            }
            Ok(())
        }
        "/snap.jpg" => {
            let frame = &pictures[0];
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: image/jpeg\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n{cors}\r\n", frame.len())?;
            stream.write_all(frame)
        }
        "/page.html" => {
            let body = b"<!doctype html><p>not a video</p>";
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n{cors}\r\n", body.len())?;
            stream.write_all(body)
        }
        _ => write!(stream, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n{cors}\r\n"),
    }
}

/// Starts the server (it lives as long as xtask) and returns its port.
pub fn start() -> Result<u16> {
    let images = util::root().join("samples").join("images");
    let pictures = Arc::new(vec![std::fs::read(images.join("bus.jpg"))?, std::fs::read(images.join("zidane.jpg"))?]);
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    let port = listener.local_addr()?.port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let pictures = pictures.clone();
            std::thread::spawn(move || {
                let _ = handle(stream, &pictures);
            });
        }
    });
    Ok(port)
}
