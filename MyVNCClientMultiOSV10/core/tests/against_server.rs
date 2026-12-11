//! The viewer against a real server over TCP: the MyVNCServer engine runs in this process on its test
//! picture. Every encoding is compared pixel by pixel with the server's picture; every security type,
//! the colour depths, input, clipboard, chat, file transfer, listening mode and the extensions are used.

use myvnc_core::config::{hash_password, new_salt, Config, Permissions, User};
use myvnc_core::identity::Identity;
use myvnc_core::platform::test as tp;
use myvnc_core::security::vncauth as server_vncauth;
use myvnc_core::server::{Cmd, Server};
use myvncclient_core::files::Job;
use myvncclient_core::knownhosts::{Check, KnownHosts};
use myvncclient_core::listen::Listener;
use myvncclient_core::options::Options;
use myvncclient_core::pixels::ColorLevel;
use myvncclient_core::{Event, Host, Session};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

static LOCK: Mutex<()> = Mutex::new(());
static NEXT: AtomicU32 = AtomicU32::new(1);

fn config() -> Config {
    Config {
        capture: "test".into(),
        port: 0,
        http_port: 0,
        http_enabled: false,
        ipv6: false,
        loopback_only: true,
        password: server_vncauth::obscure("secret"),
        view_password: server_vncauth::obscure("viewonly"),
        poll_ms: 5,
        max_fps: 120,
        raw_keyboard: true,
        ..Config::default()
    }
}

fn server(cfg: Config) -> Arc<Server> {
    tp::FROZEN.store(true, Ordering::Relaxed);
    let s = Server::new(None, cfg, Identity::ephemeral(), None);
    s.start().expect("start");
    s
}

fn port(s: &Server) -> u16 {
    s.shared.bound.lock().unwrap().rfb_port
}

#[derive(Default)]
struct TestHost {
    events: Mutex<Vec<Event>>,
    cv: Condvar,
    creds: Mutex<Option<(String, String)>>,
    asked_for_user: AtomicBool,
    distrust: AtomicBool,
    identities: Mutex<Vec<(String, Check)>>,
}

impl Host for TestHost {
    fn event(&self, _session: u32, event: Event) {
        self.events.lock().unwrap().push(event);
        self.cv.notify_all();
    }
    fn credentials(&self, _session: u32, need_user: bool) -> Option<(String, String)> {
        self.asked_for_user.store(need_user, Ordering::Relaxed);
        self.creds.lock().unwrap().clone()
    }
    fn identity(&self, _session: u32, kind: &str, _fingerprint: &str, check: &Check) -> bool {
        self.identities.lock().unwrap().push((kind.to_string(), check.clone()));
        !self.distrust.load(Ordering::Relaxed)
    }
}

impl TestHost {
    fn wait(&self, what: &str, timeout: Duration, pred: impl Fn(&[Event]) -> bool) {
        let until = Instant::now() + timeout;
        let mut ev = self.events.lock().unwrap();
        while !pred(&ev) {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                panic!("timed out waiting for {what}; events: {:?}", ev.iter().map(short).collect::<Vec<_>>());
            }
            ev = self.cv.wait_timeout(ev, left).unwrap().0;
        }
    }
    fn closed(&self) -> Option<(String, String)> {
        self.events.lock().unwrap().iter().find_map(|e| match e {
            Event::Closed { code, detail } => Some((code.clone(), detail.clone())),
            _ => None,
        })
    }
    fn has(&self, f: impl Fn(&Event) -> bool) -> bool {
        self.events.lock().unwrap().iter().any(f)
    }
}

fn short(e: &Event) -> String {
    match e {
        Event::Cursor { width, height, .. } => format!("Cursor {width}x{height}"),
        other => format!("{other:?}").chars().take(120).collect(),
    }
}

fn known() -> Arc<KnownHosts> {
    let dir = std::env::temp_dir().join(format!("myvncclient-test-{}", std::process::id()));
    Arc::new(KnownHosts::load(dir.join(format!("known-{}.json", NEXT.fetch_add(1, Ordering::Relaxed)))))
}

fn options(port: u16) -> Options {
    // Lossless, so the picture can be compared exactly.
    Options { host: "127.0.0.1".into(), port, password: "secret".into(), jpeg: false, ..Options::default() }
}

fn connect(o: Options) -> (Arc<Session>, Arc<TestHost>) {
    let host = Arc::new(TestHost::default());
    let s = Session::connect(NEXT.fetch_add(1, Ordering::Relaxed), o, host.clone(), known());
    (s, host)
}

fn wait_connected(host: &TestHost) {
    host.wait("connected", Duration::from_secs(30), |ev| ev.iter().any(|e| matches!(e, Event::Connected { .. } | Event::Closed { .. })));
    if let Some(c) = host.closed() {
        panic!("closed instead of connecting: {c:?}");
    }
}

/// The picture equals the server's within `tolerance` per channel; returns the average difference.
fn screen_matches(s: &Session, tolerance: i32) -> Result<f64, String> {
    let (w, h, data) = s.screen();
    if (w as u32, h as u32) != (tp::WIDTH, tp::HEIGHT) {
        return Err(format!("size {w}x{h}"));
    }
    let f = tp::draw(0.0);
    // The test picture shows its pointer where the last test left it: that corner does not count.
    let (px, py) = tp::pointer().map(|(x, y)| (x as i64, y as i64)).unwrap_or((-100, -100));
    let mut bad = 0usize;
    let mut sum = 0u64;
    let mut first = None;
    for y in 0..h as u32 {
        for x in 0..w as u32 {
            let want = f.pixel(x, y);
            let i = ((y * w as u32 + x) * 4) as usize;
            let got = [data[i] as i32, data[i + 1] as i32, data[i + 2] as i32];
            let exp = [((want >> 16) & 255) as i32, ((want >> 8) & 255) as i32, (want & 255) as i32];
            let near_pointer = (x as i64 - px).abs() < 40 && (y as i64 - py).abs() < 40;
            let d = if near_pointer { 0 } else { (0..3).map(|c| (got[c] - exp[c]).abs()).max().unwrap() };
            sum += d as u64;
            if d > tolerance {
                bad += 1;
                first.get_or_insert((x, y, got, exp));
            }
        }
    }
    let avg = sum as f64 / (w as f64 * h as f64);
    if bad > 0 {
        return Err(format!("{bad} pixels differ; first {first:?}; average {avg:.2}"));
    }
    Ok(avg)
}

fn wait_picture(s: &Session, tolerance: i32) -> f64 {
    let until = Instant::now() + Duration::from_secs(20);
    loop {
        match screen_matches(s, tolerance) {
            Ok(avg) => return avg,
            Err(e) if Instant::now() > until => panic!("picture: {e}"),
            Err(_) => std::thread::sleep(Duration::from_millis(50)),
        }
    }
}

fn wait_for(what: &str, f: impl Fn() -> bool) {
    let until = Instant::now() + Duration::from_secs(20);
    while !f() {
        assert!(Instant::now() < until, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn every_encoding_pixel_exact() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let srv = server(config());
    for enc in ["Tight", "ZRLE", "TRLE", "Hextile", "Zlib", "CoRRE", "RRE", "Raw"] {
        let (s, host) = connect(Options { encodings: vec![enc.into()], jpeg: false, ..options(port(&srv)) });
        wait_connected(&host);
        wait_picture(&s, 0);
        let st = s.stats_json();
        assert_eq!(st["encoding"], enc, "{enc}: {st}");
        s.close();
    }
    // Tight with JPEG: close, not exact.
    let (s, host) = connect(Options { encodings: vec!["Tight".into()], jpeg: true, quality: 9, ..options(port(&srv)) });
    wait_connected(&host);
    let avg = wait_picture(&s, 96);
    assert!(avg < 4.0, "JPEG average difference {avg}");
    s.close();
    srv.stop();
}

#[test]
fn colour_depths() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let srv = server(config());
    // 2 bits of blue in 8-bit colour: steps of 85, so up to 43 off.
    for (color, tolerance) in [(ColorLevel::Medium, 8), (ColorLevel::Low, 43), (ColorLevel::Palette, 43)] {
        for enc in ["ZRLE", "Hextile", "Tight", "Raw"] {
            let (s, host) = connect(Options { color, encodings: vec![enc.into()], ..options(port(&srv)) });
            wait_connected(&host);
            wait_picture(&s, tolerance);
            assert!(s.info().format.contains(if color == ColorLevel::Medium { "16 bpp" } else { "8 bpp" }));
            s.close();
        }
    }
    srv.stop();
}

#[test]
fn security_types() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let srv = server(config());
    // Prefer encryption: RSA-AES-256 for the whole session; the server key is new, then known.
    let k = known();
    let host = Arc::new(TestHost::default());
    let s = Session::connect(1, options(port(&srv)), host.clone(), k.clone());
    wait_connected(&host);
    let info = s.info();
    assert_eq!(info.security, "RSA-AES-256");
    assert!(info.encrypted);
    assert_eq!(host.identities.lock().unwrap()[0], ("rsa".to_string(), Check::New));
    wait_picture(&s, 0);
    s.close();
    let host = Arc::new(TestHost::default());
    let s = Session::connect(2, options(port(&srv)), host.clone(), k.clone());
    wait_connected(&host);
    assert!(host.identities.lock().unwrap().is_empty(), "a known server is not asked about again");
    s.close();

    // Prefer no encryption: RSA-AES still keeps the password from being read.
    let (s, host) = connect(Options { encryption: "preferOff".into(), ..options(port(&srv)) });
    wait_connected(&host);
    assert_eq!(s.info().security, "RSA-AES-256 (login only)");
    assert!(!s.info().encrypted);
    wait_for("file transfer by the extension", || s.info().files);
    wait_picture(&s, 0);
    s.close();

    // The password asked for when not saved; a wrong one fails.
    let (s, host) = connect(Options { password: String::new(), encryption: "preferOff".into(), ..options(port(&srv)) });
    *host.creds.lock().unwrap() = Some((String::new(), "secret".into()));
    let _ = &s;
    wait_connected(&host);
    s.close();
    let (_s, host) = connect(Options { password: "wrong".into(), ..options(port(&srv)) });
    host.wait("closed", Duration::from_secs(30), |ev| ev.iter().any(|e| matches!(e, Event::Closed { .. })));
    assert_eq!(host.closed().unwrap().0, "authFailed");
    // Cancelled prompt.
    let (_s, host) = connect(Options { password: String::new(), ..options(port(&srv)) });
    host.wait("closed", Duration::from_secs(30), |ev| ev.iter().any(|e| matches!(e, Event::Closed { .. })));
    assert_eq!(host.closed().unwrap().0, "cancelled");
    // Refusing the server's identity stops before the password goes out.
    let (_s, host) = connect(options(port(&srv)));
    host.distrust.store(true, Ordering::Relaxed);
    host.wait("closed", Duration::from_secs(30), |ev| ev.iter().any(|e| matches!(e, Event::Closed { .. })));
    assert_eq!(host.closed().unwrap().0, "identityRejected");
    // The view-only password: no input reaches the server.
    tp::clear_events();
    let (s, host) = connect(Options { password: "viewonly".into(), ..options(port(&srv)) });
    wait_connected(&host);
    s.key(0x62, 0, true);
    std::thread::sleep(Duration::from_millis(300));
    assert!(!tp::events().iter().any(|e| e == "key 98 down"));
    s.close();
    srv.stop();

    // VeNCrypt (TLS) only: RSA-AES off on the server.
    let srv = server(Config { sec_rsa_aes: false, ..config() });
    let (s, host) = connect(Options { encryption: "always".into(), ..options(port(&srv)) });
    wait_connected(&host);
    assert_eq!(s.info().security, "VeNCrypt X509Vnc");
    assert!(s.info().encrypted);
    assert_eq!(host.identities.lock().unwrap()[0].0, "tls");
    wait_picture(&s, 0);
    s.close();
    // Only unencrypted types left: "always" refuses.
    srv.stop();
    let srv = server(Config { sec_rsa_aes: false, sec_vencrypt: false, ..config() });
    let (_s, host) = connect(Options { encryption: "always".into(), ..options(port(&srv)) });
    host.wait("closed", Duration::from_secs(30), |ev| ev.iter().any(|e| matches!(e, Event::Closed { .. })));
    assert_eq!(host.closed().unwrap().0, "noEncryption");
    // Tight security (VNC password inside) brings file transfer by its own capability lists.
    let (s, host) = connect(Options { encryption: "preferOff".into(), ..options(port(&srv)) });
    wait_connected(&host);
    assert_eq!(s.info().security, "Tight");
    assert!(s.info().files);
    s.close();
    // The server's order.
    let (s, host) = connect(Options { encryption: "server".into(), ..options(port(&srv)) });
    wait_connected(&host);
    assert!(["VNC", "Tight"].contains(&s.info().security.as_str()));
    s.close();
    srv.stop();
    // Only the plain VNC password.
    let srv = server(Config { sec_rsa_aes: false, sec_vencrypt: false, sec_tight: false, ..config() });
    let (s, host) = connect(options(port(&srv)));
    wait_connected(&host);
    assert_eq!(s.info().security, "VNC");
    assert!(!s.info().chat || s.info().files, "the extension answers");
    wait_picture(&s, 0);
    s.close();
    srv.stop();

    // No authentication.
    let srv = server(Config { auth: "none".into(), ..config() });
    let (s, host) = connect(Options { password: String::new(), encryption: "preferOff".into(), ..options(port(&srv)) });
    wait_connected(&host);
    s.close();
    srv.stop();

    // User names: VeNCrypt X509Plain, RSA-AES with a user name, a wrong user.
    let salt = new_salt();
    let user = User { name: "kim".into(), hash: hash_password(&salt, "pw123"), salt, permissions: Permissions::default(), enabled: true };
    let srv = server(Config { auth: "users".into(), users: vec![user], sec_rsa_aes: false, ..config() });
    let (s, host) = connect(Options { username: "kim".into(), password: "pw123".into(), ..options(port(&srv)) });
    wait_connected(&host);
    assert_eq!(s.info().security, "VeNCrypt X509Plain");
    s.close();
    srv.stop();
    let salt = new_salt();
    let user = User { name: "kim".into(), hash: hash_password(&salt, "pw123"), salt, permissions: Permissions::default(), enabled: true };
    let srv = server(Config { auth: "users".into(), users: vec![user], sec_vencrypt: false, ..config() });
    let (s, host) = connect(Options { username: String::new(), password: String::new(), ..options(port(&srv)) });
    *host.creds.lock().unwrap() = Some(("kim".into(), "pw123".into()));
    wait_connected(&host);
    assert!(host.asked_for_user.load(Ordering::Relaxed), "the user name was asked for");
    assert_eq!(s.info().security, "RSA-AES-256");
    s.close();
    let (_s, host) = connect(Options { username: "lee".into(), password: "pw123".into(), ..options(port(&srv)) });
    host.wait("closed", Duration::from_secs(30), |ev| ev.iter().any(|e| matches!(e, Event::Closed { .. })));
    assert_eq!(host.closed().unwrap().0, "authFailed");
    srv.stop();
}

#[test]
fn input_clipboard_chat_extensions() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let srv = server(config());
    let events = srv.shared.events.subscribe();
    tp::clear_events();
    let (s, host) = connect(options(port(&srv)));
    wait_connected(&host);
    wait_picture(&s, 0);
    // The server's answers to the extensions this viewer lists.
    wait_for("extensions", || {
        let i = s.info();
        i.continuous && i.qemu_keys && i.ext_clipboard && i.ext_desktop_size && i.files && i.chat
    });
    assert!(host.has(|e| matches!(e, Event::Cursor { .. })), "the pointer's shape arrives");

    s.key(0x61, 30, true);
    s.key(0x61, 30, false);
    s.pointer(100, 50, 1);
    s.pointer(100, 50, 0);
    s.wheel(10, 10, 0, -1);
    wait_for("input", || {
        let e = tp::events();
        e.iter().any(|x| x == "scancode 30 97 down") && e.iter().any(|x| x == "pointer 100,50 1") && e.iter().any(|x| x == "pointer 10,10 8")
    });
    // Keys held when the session ends are let go.
    tp::clear_events();
    s.key(0xffe3, 0x1d, true);
    s.release_keys();
    wait_for("release", || tp::events().iter().any(|x| x.ends_with("65507 up")));
    // Ctrl+Alt+Del: three presses and three releases in order.
    tp::clear_events();
    s.send_keys(&[0xffe3, 0xffe9, 0xffff]);
    wait_for("ctrl-alt-del", || tp::events().iter().filter(|x| x.starts_with("key")).count() >= 6);

    // Clipboard both ways (extended clipboard: UTF-8).
    s.clipboard("안녕 hello\nline");
    wait_for("clipboard to the server", || myvnc_core::clipboard::get(true).map(|t| t.replace("\r\n", "\n")).as_deref() == Some("안녕 hello\nline"));
    srv.shared.broadcast(Cmd::Clipboard("서버 text".into()));
    host.wait("clipboard from the server", Duration::from_secs(10), |ev| ev.iter().any(|e| matches!(e, Event::Clipboard { text } if text == "서버 text")));

    // Chat both ways.
    s.chat("hi there");
    let until = Instant::now() + Duration::from_secs(10);
    let mut got = false;
    while Instant::now() < until && !got {
        got = events.recv_timeout(Duration::from_millis(100)).map(|e| matches!(e, myvnc_core::events::Event::Chat { ref text, incoming: true, .. } if text == "hi there")).unwrap_or(false);
    }
    assert!(got, "chat reached the server");
    srv.shared.broadcast(Cmd::Chat("answer".into()));
    host.wait("chat from the server", Duration::from_secs(10), |ev| ev.iter().any(|e| matches!(e, Event::Chat { text, incoming: true, .. } if text == "answer")));

    // Asking for another screen size: the server says no, politely.
    assert!(s.resize_remote(800, 600));
    host.wait("resize answer", Duration::from_secs(10), |ev| ev.iter().any(|e| matches!(e, Event::ResizeResult { ok: false, .. })));

    // A screenshot and a thumbnail.
    let png = s.screenshot_png();
    assert_eq!(&png[1..4], b"PNG");
    let jpeg = s.thumbnail_jpeg(240).unwrap();
    assert_eq!(&jpeg[0..2], &[0xff, 0xd8]);

    // Without continuous updates the viewer asks for each update itself.
    s.close();
    let (s, host) = connect(Options { continuous: false, cursor_shape: false, clipboard: false, raw_keyboard: false, ..options(port(&srv)) });
    wait_connected(&host);
    wait_picture(&s, 0);
    std::thread::sleep(Duration::from_millis(300));
    let i = s.info();
    assert!(!i.qemu_keys && !i.ext_clipboard);
    assert!(s.stats_json()["updates"].as_u64().unwrap() >= 1);
    s.close();
    srv.stop();
}

#[test]
fn file_transfer() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let remote = tempfile::tempdir().unwrap();
    let local = tempfile::tempdir().unwrap();
    std::fs::write(remote.path().join("server.txt"), "from the server").unwrap();
    std::fs::create_dir(remote.path().join("docs")).unwrap();
    std::fs::write(remote.path().join("docs").join("a.bin"), vec![7u8; 300_000]).unwrap();
    let srv = server(Config { file_root: remote.path().to_string_lossy().into_owned(), ..config() });
    // Over RSA-AES (the server's extension says file transfer is there) and over Tight security.
    for encryption in ["prefer", "preferOff"] {
        let (s, host) = connect(Options { encryption: encryption.into(), ..options(port(&srv)) });
        wait_connected(&host);
        wait_for("file transfer", || s.info().files && s.info().file_changes);
        let list = s.list_files("/").unwrap();
        let names: Vec<_> = list.iter().map(|e| (e.name.as_str(), e.folder)).collect();
        assert!(names.contains(&("docs", true)) && names.contains(&("server.txt", false)), "{names:?}");
        assert_eq!(list[0].name, "docs", "folders first");

        // Download a file and a folder.
        let id = s.queue_transfer(Job::Download { remote: "/server.txt".into(), local: local.path().join("server.txt"), folder: false, size: 15 }).unwrap();
        let id2 = s.queue_transfer(Job::Download { remote: "/docs".into(), local: local.path().join("docs"), folder: true, size: 0 }).unwrap();
        for i in [id, id2] {
            host.wait("download", Duration::from_secs(30), |ev| ev.iter().any(|e| matches!(e, Event::Transfer { id, finished: true, .. } if *id == i)));
            assert!(host.has(|e| matches!(e, Event::Transfer { id, finished: true, error, .. } if *id == i && error.is_empty())), "{:?}", host.events.lock().unwrap().iter().filter(|e| matches!(e, Event::Transfer { .. })).collect::<Vec<_>>());
        }
        assert_eq!(std::fs::read_to_string(local.path().join("server.txt")).unwrap(), "from the server");
        assert_eq!(std::fs::read(local.path().join("docs").join("a.bin")).unwrap().len(), 300_000);

        // Upload a file and a folder.
        let up = local.path().join("up");
        std::fs::create_dir_all(up.join("inner")).unwrap();
        std::fs::write(up.join("big.bin"), (0..1_000_000u32).map(|i| (i % 251) as u8).collect::<Vec<_>>()).unwrap();
        std::fs::write(up.join("inner").join("note.txt"), "inner note").unwrap();
        let target = format!("/up-{encryption}");
        let id = s.queue_transfer(Job::Upload { local: up.clone(), remote: target.clone() }).unwrap();
        host.wait("upload", Duration::from_secs(60), |ev| ev.iter().any(|e| matches!(e, Event::Transfer { id: i, finished: true, .. } if *i == id)));
        assert!(host.has(|e| matches!(e, Event::Transfer { id: i, finished: true, error, .. } if *i == id && error.is_empty())), "{:?}", host.events.lock().unwrap().iter().filter(|e| matches!(e, Event::Transfer { .. })).collect::<Vec<_>>());
        let rp = remote.path().join(&target[1..]);
        assert_eq!(std::fs::read(rp.join("big.bin")).unwrap(), std::fs::read(up.join("big.bin")).unwrap());
        assert_eq!(std::fs::read_to_string(rp.join("inner").join("note.txt")).unwrap(), "inner note");

        // New folder, rename, delete.
        let folder = format!("/new-{encryption}");
        s.make_folder(&folder).unwrap();
        assert!(remote.path().join(&folder[1..]).is_dir());
        let renamed = format!("{folder}-renamed");
        s.rename_file(&folder, &renamed).unwrap();
        assert!(remote.path().join(&renamed[1..]).is_dir());
        s.delete_file(&renamed).unwrap();
        assert!(!remote.path().join(&renamed[1..]).exists());
        assert!(s.delete_file("/no-such-file").is_err());
        assert!(s.list_files("/no-such-folder").is_err());
        s.close();
    }
    srv.stop();

    // Downloads only: changes are refused.
    let srv = server(Config { file_root: remote.path().to_string_lossy().into_owned(), file_upload: false, ..config() });
    let (s, host) = connect(options(port(&srv)));
    wait_connected(&host);
    wait_for("file transfer", || s.info().files);
    assert!(!s.info().file_changes);
    assert_eq!(s.make_folder("/x").unwrap_err(), "noChanges");
    s.close();
    srv.stop();
}

#[test]
fn listening_mode_and_repeat_connections() {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let srv = server(config());
    let host = Arc::new(TestHost::default());
    let sessions: Arc<Mutex<Vec<Arc<Session>>>> = Arc::default();
    let (h2, s2) = (host.clone(), sessions.clone());
    let k = known();
    let listener = Listener::start(0, move |tcp| {
        let o = Options { password: "secret".into(), jpeg: false, ..Options::default() };
        s2.lock().unwrap().push(Session::accept(9, tcp, o, h2.clone(), k.clone()));
    })
    .unwrap();
    srv.connect_reverse("127.0.0.1", listener.port, false).unwrap();
    wait_connected(&host);
    let s = sessions.lock().unwrap()[0].clone();
    assert!(s.info().reverse);
    wait_picture(&s, 0);
    s.close();
    listener.stop();

    // The server closing the connection is reported as such.
    let (s, host) = connect(options(port(&srv)));
    wait_connected(&host);
    srv.stop();
    host.wait("closed", Duration::from_secs(20), |ev| ev.iter().any(|e| matches!(e, Event::Closed { .. })));
    assert_eq!(host.closed().unwrap().0, "closedByServer");
    drop(s);

    // Nobody listening.
    let (_s, host) = connect(Options { timeout: 3, ..options(1) });
    host.wait("closed", Duration::from_secs(20), |ev| ev.iter().any(|e| matches!(e, Event::Closed { .. })));
    assert_eq!(host.closed().unwrap().0, "connect");
}
