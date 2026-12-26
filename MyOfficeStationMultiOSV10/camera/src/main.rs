//! The camera without a window, for computers without a screen. With one: MyOfficeStationCamera.
//!
//! myofficestation-camera [--list] [--source name|index|test] [--name N] [--host H] [--port 8719]
//!   [--rtsp 8554] [--user admin] [--password P] [--data folder]
use camera::settings::Settings;
use camera::{source, Camera, Service};
use std::path::PathBuf;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let get = |k: &str| args.iter().position(|a| a == k).and_then(|i| args.get(i + 1)).cloned();
    if args.iter().any(|a| a == "--help") {
        println!("myofficestation-camera [--list] [--source name|index|test] [--name N] [--host 0.0.0.0] [--port 8719] [--rtsp 8554] [--user admin] [--password P] [--data folder] [--with-parent]\nWithout options: as set in the camera's window, at first the first webcam for this computer only, admin / admin.");
        return;
    }
    if args.iter().any(|a| a == "--list") {
        for (i, n) in source::webcams() { println!("{i}  {n}") }
        println!("test  moving test pattern");
        return;
    }
    let folder = get("--data").map_or_else(net::camera_folder, PathBuf::from);
    let mut s = Settings::load(&folder);
    for (k, v) in [("--source", &mut s.source), ("--name", &mut s.name), ("--user", &mut s.user), ("--password", &mut s.password)] { if let Some(x) = get(k) { *v = x } }
    let n = |k: &str, d: u16| get(k).and_then(|p| p.parse().ok()).unwrap_or(d);
    let host = get("--host").unwrap_or_else(|| s.host().into());
    let name = s.shown_name();
    match Service::start(Camera::new(&name, &s.user, &s.password, &s.source, s.size()), &host, n("--port", 8719), n("--rtsp", 8554), !host.starts_with("127.")) {
        Ok(service) => {
            println!("{name}\n  page   http://127.0.0.1:{}/   (picture, address and password)\n  ONVIF  port {}\n  RTSP   port {}\nCtrl+C ends", service.http, service.http, service.rtsp);
            // Started by another program: it closes the pipe when it ends, and so does this.
            if args.iter().any(|a| a == "--with-parent") { let _ = std::io::copy(&mut std::io::stdin(), &mut std::io::sink()); return }
            loop { std::thread::park() }
        }
        Err(e) => { eprintln!("cannot start: {e}"); std::process::exit(1) }
    }
}
