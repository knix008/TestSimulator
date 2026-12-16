//! The server's newer features over real sockets: the TURN relay, recording on the server (through
//! a real WebRTC connection to the media router).

mod common;

use common::*;
use mymeet_server::turn::{kind_of, md5, xor_address, Builder, Message};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, UdpSocket};
use std::time::{Duration, Instant};

/// A TURN request as a browser makes it (attributes, peer, credentials when known).
fn turn_request(method: u16, attrs: &[(u16, Vec<u8>)], peer: Option<SocketAddr>, cred: Option<(&str, &str, &str, &str)>) -> Vec<u8> {
    let tid: [u8; 12] = rand::random();
    let mut b = Builder::new(kind_of(method, 0), &tid);
    for (t, v) in attrs {
        b = b.attr(*t, v);
    }
    if let Some(p) = peer {
        b = b.address(0x0012, p);
    }
    match cred {
        None => b.finish(None),
        Some((user, pass, realm, nonce)) => {
            let key = md5(format!("{user}:{realm}:{pass}").as_bytes());
            b.attr(0x0006, user.as_bytes()).attr(0x0014, realm.as_bytes()).attr(0x0015, nonce.as_bytes()).finish(Some(&key))
        }
    }
}

fn read_frame(s: &mut TcpStream) -> Vec<u8> {
    let mut head = [0u8; 4];
    s.read_exact(&mut head).unwrap();
    let len = u16::from_be_bytes([head[2], head[3]]) as usize;
    let total = if (0x40..=0x7F).contains(&head[0]) { (4 + len).div_ceil(4) * 4 } else { 20 + len };
    let mut rest = vec![0u8; total - 4];
    s.read_exact(&mut rest).unwrap();
    [head.to_vec(), rest].concat()
}

#[test]
fn turn_over_tcp_on_the_meeting_port_relays_to_a_udp_peer() {
    let (port, dir, _run) = server();
    let (_ws, welcome) = Ws::hello(port, "Kim");
    let user = welcome["turn"]["username"].as_str().expect("the welcome carries TURN credentials").to_string();
    let pass = welcome["turn"]["credential"].as_str().unwrap().to_string();
    let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    // The first byte 0x00 makes the connection a TURN one (not HTTP, not TLS).
    s.write_all(&turn_request(0x003, &[(0x0019, vec![17, 0, 0, 0])], None, None)).unwrap();
    let r = Message::parse(&read_frame(&mut s)).unwrap();
    assert_eq!(r.class(), 3, "401 first");
    let (realm, nonce) = (r.text(0x0014), r.text(0x0015));
    let cred = Some((user.as_str(), pass.as_str(), realm.as_str(), nonce.as_str()));
    s.write_all(&turn_request(0x003, &[(0x0019, vec![17, 0, 0, 0])], None, cred)).unwrap();
    let r = Message::parse(&read_frame(&mut s)).unwrap();
    assert_eq!(r.class(), 2, "allocated over TCP");
    let relayed = xor_address(r.get(0x0016).unwrap(), &r.tid).unwrap();
    let peer = UdpSocket::bind("127.0.0.1:0").unwrap();
    peer.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let peer_addr = peer.local_addr().unwrap();
    s.write_all(&turn_request(0x009, &[(0x000C, vec![0x40, 0x00, 0, 0])], Some(peer_addr), cred)).unwrap();
    assert_eq!(Message::parse(&read_frame(&mut s)).unwrap().class(), 2, "channel bound");
    // ChannelData over TCP (padded) → the peer; the peer's answer comes back as ChannelData.
    s.write_all(&mymeet_server::turn::channel_data(0x4000, b"media out", true)).unwrap();
    let mut buf = [0u8; 2000];
    let (n, from) = peer.recv_from(&mut buf).unwrap();
    assert_eq!((&buf[..n], from.port()), (&b"media out"[..], relayed.port()));
    peer.send_to(b"media back", relayed).unwrap();
    let f = read_frame(&mut s);
    assert_eq!(&f[..2], &[0x40, 0x00]);
    assert_eq!(&f[4..4 + 10], b"media back");
    // The admin status counts it.
    let st = _run.hub.status();
    assert_eq!(st["turn"]["allocations"], 1);
    drop(s);
    let end = Instant::now() + Duration::from_secs(3);
    while _run.hub.turn.allocations() != 0 && Instant::now() < end {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(_run.hub.turn.allocations(), 0, "the connection's allocation goes with it");
    let _ = std::fs::remove_dir_all(dir);
}

// ───────── a WebRTC client (str0m) that sends a camera to the router

struct Peer {
    rtc: str0m::Rtc,
    sock: UdpSocket,
    addr: SocketAddr,
    connected: bool,
    /// What came in: the media time, when, and the frame.
    got: Vec<(f64, Instant, Vec<u8>)>,
    /// The connection carries this many bits a second (the rest is lost), and its free room now.
    limit: Option<f64>,
    room: f64,
    read: Instant,
}

impl Peer {
    fn new() -> Peer {
        let sock = UdpSocket::bind("127.0.0.1:0").unwrap();
        sock.set_nonblocking(true).unwrap();
        let addr = sock.local_addr().unwrap();
        let mut rtc = str0m::Rtc::builder().build(Instant::now());
        rtc.add_local_candidate(str0m::Candidate::host(addr, "udp").unwrap());
        Peer { rtc, sock, addr, connected: false, got: Vec::new(), limit: None, room: 0.0, read: Instant::now() }
    }

    /// Sends what the connection wants sent, reads what came, and moves its clock on.
    fn pump(&mut self) {
        loop {
            match self.rtc.poll_output().unwrap() {
                str0m::Output::Transmit(t) => {
                    let _ = self.sock.send_to(&t.contents, t.destination);
                }
                str0m::Output::Event(str0m::Event::Connected) => self.connected = true,
                str0m::Output::Event(str0m::Event::MediaData(d)) => self.got.push((d.time.as_seconds(), Instant::now(), d.data.to_vec())),
                str0m::Output::Event(_) => {}
                str0m::Output::Timeout(_) => break,
            }
        }
        let mut buf = vec![0u8; 2000];
        while let Ok((n, from)) = self.sock.recv_from(&mut buf) {
            if let Some(l) = self.limit {
                let now = Instant::now();
                self.room = (self.room + l * now.duration_since(self.read).as_secs_f64()).min(l * 0.15);
                self.read = now;
                if self.room < n as f64 * 8.0 {
                    continue;
                }
                self.room -= n as f64 * 8.0;
            }
            let Ok(contents) = buf[..n].try_into() else { continue };
            let input = str0m::Input::Receive(Instant::now(), str0m::net::Receive { proto: str0m::net::Protocol::Udp, source: from, destination: self.addr, contents });
            if self.rtc.accepts(&input) {
                let _ = self.rtc.handle_input(input);
            }
        }
        let _ = self.rtc.handle_input(str0m::Input::Timeout(Instant::now()));
    }

    fn write(&mut self, mid: str0m::media::Mid, codec: str0m::format::Codec, rtp: u64, hz: str0m::media::Frequency, data: Vec<u8>) {
        let Some(w) = self.rtc.writer(mid) else { return };
        let Some(pt) = w.payload_params().find(|p| p.spec().codec == codec).map(|p| p.pt()) else { return };
        let _ = w.write(pt, Instant::now(), str0m::media::MediaTime::new(rtp, hz), data);
    }
}

/// The router's offers (`sfu` messages) answered by this window.
fn answer_offers(ws: &mut Ws, peer: &mut Peer) {
    for v in ws.drain() {
        if v["t"] == "sfu" && v["data"]["description"]["type"] == "offer" {
            let offer = str0m::change::SdpOffer::from_sdp_string(v["data"]["description"]["sdp"].as_str().unwrap()).unwrap();
            let answer = peer.rtc.sdp_api().accept_offer(offer).unwrap();
            ws.send(json!({ "t": "sfu", "data": { "description": { "type": "answer", "sdp": answer.to_sdp_string() } } }));
        }
    }
}

#[test]
fn each_viewer_gets_the_layer_its_picture_and_its_connection_take() {
    use str0m::media::{Direction, MediaKind, Simulcast, SimulcastLayer};
    let (port, dir, _run) = server();
    let (mut cam, w) = Ws::hello(port, "Camera");
    assert_eq!(w["sfuLayers"], true, "the server says it takes layers");
    cam.send(json!({ "t": "create", "title": "Layers", "settings": { "waitingRoom": false, "media": "sfu" } }));
    let code = cam.expect("created")["code"].as_str().unwrap().to_string();
    cam.expect("joined");
    let (mut viewer, _) = Ws::hello(port, "Viewer");
    viewer.send(json!({ "t": "join", "code": code }));
    viewer.expect("joined");
    let connect = |ws: &mut Ws, peer: &mut Peer, offer: str0m::change::SdpOffer, pending| {
        ws.send(json!({ "t": "sfu", "data": { "description": { "type": "offer", "sdp": offer.to_sdp_string() } } }));
        let answer = ws.expect_where(|v| v["t"] == "sfu" && v["data"]["description"]["type"] == "answer");
        let sdp = answer["data"]["description"]["sdp"].as_str().unwrap().to_string();
        peer.rtc.sdp_api().accept_answer(pending, str0m::change::SdpAnswer::from_sdp_string(&sdp).unwrap()).unwrap();
        let end = Instant::now() + Duration::from_secs(10);
        while !peer.connected {
            peer.pump();
            std::thread::sleep(Duration::from_millis(2));
            assert!(Instant::now() < end, "no WebRTC connection to the router");
        }
        sdp
    };
    let mut sender = Peer::new();
    let mut api = sender.rtc.sdp_api();
    let mut layers = Simulcast::new();
    for rid in ["l", "m", "h"] {
        layers.add_send_layer(SimulcastLayer::new(rid));
    }
    let mid = api.add_media(MediaKind::Video, Direction::SendOnly, Some("camC".into()), Some("vC".into()), Some(layers));
    let (offer, pending) = api.apply().unwrap();
    let sdp = connect(&mut cam, &mut sender, offer, pending);
    assert!(sdp.contains("a=simulcast:recv"), "{sdp}");
    let mut eye = Peer::new();
    let mut api = eye.rtc.sdp_api();
    api.add_media(MediaKind::Audio, Direction::RecvOnly, None, None, None);
    let (offer, pending) = api.apply().unwrap();
    connect(&mut viewer, &mut eye, offer, pending);
    viewer.s.set_read_timeout(Some(Duration::from_millis(1))).unwrap();

    // 25 pictures a second in three layers of 100, 400 and 1500 kbit/s, each with its own clock and
    // a key frame every second (staggered). The last byte of a picture names its layer.
    let start = Instant::now();
    let mut i: u64 = 0;
    let mut run = |viewer: &mut Ws, eye: &mut Peer, until: &dyn Fn(&Peer) -> bool, most: Duration, what: &str| {
        let begin = Instant::now();
        while !until(eye) {
            assert!(begin.elapsed() < most, "{what}: the last pictures came in layers {:?}", eye.got.iter().rev().take(8).map(|g| *g.2.last().unwrap()).collect::<Vec<_>>());
            for (n, (rid, size)) in [("l", 500usize), ("m", 2000), ("h", 7500)].into_iter().enumerate() {
                let key = i % 25 == n as u64 * 8;
                let mut data = vp8(key, n as u8);
                let tail = data.split_off(if key { 10 } else { 3 });
                data.resize(size, 0x55);
                data.extend(tail);
                let Some(w) = sender.rtc.writer(mid) else { continue };
                let Some(pt) = w.payload_params().find(|p| p.spec().codec == str0m::format::Codec::Vp8).map(|p| p.pt()) else { continue };
                let time = str0m::media::MediaTime::new(1_000_000 * (3 - n as u64) + i * 3600, str0m::media::Frequency::NINETY_KHZ);
                let _ = w.rid(rid.into()).write(pt, Instant::now(), time, data);
            }
            i += 1;
            let next = start + Duration::from_millis(i * 40);
            loop {
                sender.pump();
                eye.pump();
                answer_offers(viewer, eye);
                if Instant::now() >= next {
                    break;
                }
            }
        }
    };
    let last = |n: u8, count: usize| move |p: &Peer| p.got.len() >= count && p.got.iter().rev().take(count).all(|g| g.2.last() == Some(&n));
    let secs = Duration::from_secs;
    viewer.send(json!({ "t": "sfu", "data": { "view": { "camC": 120 } } }));
    run(&mut viewer, &mut eye, &last(0, 20), secs(15), "a small picture gets the small layer");
    viewer.send(json!({ "t": "sfu", "data": { "view": { "camC": 320 } } }));
    run(&mut viewer, &mut eye, &last(1, 20), secs(15), "a medium picture gets the medium layer");
    viewer.send(json!({ "t": "sfu", "data": { "view": { "camC": 900 } } }));
    run(&mut viewer, &mut eye, &last(2, 20), secs(15), "a large picture gets the large layer");
    // One picture after the other, on one clock that keeps pace, whatever the layer.
    for w in eye.got.windows(2) {
        let (dt, dw) = (w[1].0 - w[0].0, w[1].1.duration_since(w[0].1).as_secs_f64());
        assert!(dt > 0.0 && (dt - dw).abs() < 0.5, "the media time went on {dt} s in {dw} s");
    }
    // The connection gets narrow: the picture gets smaller by itself, and large again afterwards.
    eye.limit = Some(700_000.0);
    run(&mut viewer, &mut eye, &|p| !p.got.is_empty() && p.got.iter().rev().take(50).all(|g| *g.2.last().unwrap() < 2), secs(30), "a narrow connection gets a smaller layer");
    eye.limit = None;
    run(&mut viewer, &mut eye, &last(2, 20), secs(60), "a wide connection gets the large layer again");
    let _ = std::fs::remove_dir_all(dir);
}

fn vp8(key: bool, n: u8) -> Vec<u8> {
    if key {
        vec![0x10, 0x02, 0x00, 0x9D, 0x01, 0x2A, 0x40, 0x01, 0xF0, 0x00, n, n, n, n]
    } else {
        vec![0x11, 0x02, 0x00, n, n, n]
    }
}

#[test]
fn the_server_records_a_meeting_through_the_router_and_packs_a_zip() {
    let (port, dir, _run) = server();
    let (mut host, _) = Ws::hello(port, "Host");
    host.send(json!({ "t": "create", "title": "Rec", "settings": { "waitingRoom": false, "media": "sfu" } }));
    let created = host.expect("created");
    let (code, host_key) = (created["code"].as_str().unwrap().to_string(), created["hostKey"].as_str().unwrap().to_string());
    host.expect("joined");
    // A participant who is not a host may not.
    let (mut guest, _) = Ws::hello(port, "Guest");
    guest.send(json!({ "t": "join", "code": code }));
    guest.expect("joined");
    guest.send(json!({ "t": "host", "action": "serverRecord", "on": true }));
    assert_eq!(guest.expect("error")["code"], "host.only");
    host.send(json!({ "t": "host", "action": "serverRecord", "on": true }));
    let m = host.expect_where(|v| v["t"] == "meeting" && v["m"]["serverRecording"]["on"] == true);
    assert_eq!(m["m"]["sfu"], true, "a server recording goes through the router");
    let notice = guest.expect_where(|v| v["t"] == "notice" && v["key"] == "notice.serverRecordingStarted");
    assert_eq!(notice["args"]["by"], "Host");

    // The guest's window: a camera (sound and picture) to the router.
    let mut peer = Peer::new();
    let mut api = peer.rtc.sdp_api();
    let mid_a = api.add_media(str0m::media::MediaKind::Audio, str0m::media::Direction::SendOnly, Some("camG".into()), Some("aG".into()), None);
    let mid_v = api.add_media(str0m::media::MediaKind::Video, str0m::media::Direction::SendOnly, Some("camG".into()), Some("vG".into()), None);
    let (offer, pending) = api.apply().unwrap();
    guest.send(json!({ "t": "sfu", "data": { "description": { "type": "offer", "sdp": offer.to_sdp_string() } } }));
    let answer = guest.expect_where(|v| v["t"] == "sfu" && v["data"]["description"]["type"] == "answer");
    let sdp = answer["data"]["description"]["sdp"].as_str().unwrap();
    peer.rtc.sdp_api().accept_answer(pending, str0m::change::SdpAnswer::from_sdp_string(sdp).unwrap()).unwrap();
    let end = Instant::now() + Duration::from_secs(10);
    while !peer.connected {
        peer.pump();
        assert!(Instant::now() < end, "no WebRTC connection to the router");
    }
    // Two seconds: Opus every 20 ms, a picture every 100 ms (a key frame now and then).
    let start = Instant::now();
    let mut i: u64 = 0;
    while start.elapsed() < Duration::from_millis(2000) {
        peer.write(mid_a, str0m::format::Codec::Opus, i * 960, str0m::media::Frequency::FORTY_EIGHT_KHZ, vec![0xFC, 0xFF, 0xFE, (i % 250) as u8]);
        if i.is_multiple_of(5) {
            peer.write(mid_v, str0m::format::Codec::Vp8, i * 1800, str0m::media::Frequency::NINETY_KHZ, vp8(i.is_multiple_of(25), (i % 250) as u8));
        }
        i += 1;
        let next = start + Duration::from_millis(i * 20);
        while Instant::now() < next {
            peer.pump();
            std::thread::sleep(Duration::from_millis(2));
        }
    }
    host.send(json!({ "t": "host", "action": "serverRecord", "on": false }));
    host.expect_where(|v| v["t"] == "meeting" && v["m"]["serverRecording"]["on"] == false);
    // The ZIP is made on its own thread: ask until it is there.
    let end = Instant::now() + Duration::from_secs(15);
    let item = loop {
        peer.pump();
        host.send(json!({ "t": "cloudList", "meetings": [{ "code": code, "hostKey": host_key }] }));
        let list = host.expect("cloudList");
        if let Some(it) = list["items"].as_array().unwrap().iter().find(|r| r["server"] == true && r["live"] == false) {
            break it.clone();
        }
        assert!(Instant::now() < end, "the server recording was not packed: {list}");
        std::thread::sleep(Duration::from_millis(200));
    };
    assert_eq!(item["kind"], "zip");
    let (status, head, zip) = http(port, "GET", item["url"].as_str().unwrap(), "", b"");
    assert_eq!(status, 200, "{head}");
    assert!(head.to_ascii_lowercase().contains("application/zip"));
    assert_eq!(&zip[..4], &[0x50, 0x4B, 0x03, 0x04]);
    let names = String::from_utf8_lossy(&zip).to_string();
    assert!(names.contains("manifest.json") && names.contains("meeting.txt"));
    assert!(names.contains(".webm"), "the guest's camera file");
    let at = zip.windows(13).position(|w| w == b"manifest.json").unwrap();
    let json_start = zip[at..].iter().position(|b| *b == b'{').unwrap() + at;
    let mut depth = 0;
    let mut json_end = json_start;
    for (k, b) in zip[json_start..].iter().enumerate() {
        if *b == b'{' {
            depth += 1;
        } else if *b == b'}' {
            depth -= 1;
            if depth == 0 {
                json_end = json_start + k + 1;
                break;
            }
        }
    }
    let manifest: Value = serde_json::from_slice(&zip[json_start..json_end]).unwrap();
    let f = &manifest["files"][0];
    assert_eq!((f["person"].as_str(), f["audio"].as_bool(), f["video"].as_bool()), (Some("Guest"), Some(true), Some(true)), "{manifest}");
    // The recording is the meeting's: it may be deleted with its host key.
    host.send(json!({ "t": "cloudDelete", "id": item["id"], "hostKey": host_key }));
    host.expect("cloudDeleted");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn the_servers_window_looks_into_a_meeting_and_everyone_is_told() {
    let (port, dir, run) = server();
    let (mut host, _) = Ws::hello(port, "Host");
    host.send(json!({ "t": "create", "title": "Seen", "settings": { "waitingRoom": false } }));
    let code = host.expect("created")["code"].as_str().unwrap().to_string();
    host.expect("joined");
    let call = |cmd: &str, args: Value| mymeet_server::admin::call(&run.hub, cmd, &args, "Test");
    assert_eq!(call("watchStart", json!({ "code": "000-0000-000" })), Err("meeting.notFound".into()));
    let a = call("watchStart", json!({ "code": code })).unwrap()["id"].as_u64().unwrap();
    let m = host.expect_where(|v| v["t"] == "meeting" && v["m"]["serverWatching"] == true);
    assert_eq!(m["m"]["sfu"], true, "through the router while it is watched");
    host.expect_where(|v| v["t"] == "notice" && v["key"] == "notice.serverWatchStarted");
    assert_eq!(call("watchPoll", json!({ "id": a })).unwrap()["people"][0]["name"], "Host");
    // A second window: still watched when the first one closes; then the meeting is on its own again.
    let b = call("watchStart", json!({ "code": code })).unwrap()["id"].as_u64().unwrap();
    call("watchStop", json!({ "id": a })).unwrap();
    assert_eq!(call("watchPoll", json!({ "id": a })), Err("watch.gone".into()));
    host.drain();
    host.seen.clear();
    call("watchStop", json!({ "id": b })).unwrap();
    let m = host.expect_where(|v| v["t"] == "meeting" && v["m"]["serverWatching"] == false);
    assert_eq!(m["m"]["sfu"], false, "back between the windows");
    // Recorded from the server: everyone reads the server's name.
    call("recordMeeting", json!({ "code": code, "on": true })).unwrap();
    host.expect_where(|v| v["t"] == "meeting" && v["m"]["serverRecording"]["on"] == true && v["m"]["sfu"] == true);
    assert_eq!(call("recordMeeting", json!({ "code": code, "on": true })), Err("record.already".into()));
    host.drain();
    host.seen.clear();
    call("recordMeeting", json!({ "code": code, "on": false })).unwrap();
    host.expect_where(|v| v["t"] == "meeting" && v["m"]["serverRecording"]["on"] == false && v["m"]["sfu"] == false);
    // The look ends with the meeting.
    let c = call("watchStart", json!({ "code": code })).unwrap()["id"].as_u64().unwrap();
    call("end", json!({ "code": code })).unwrap();
    assert_eq!(call("watchPoll", json!({ "id": c })), Err("watch.gone".into()));
    // End-to-end encrypted: neither seen nor recorded.
    host.drain();
    host.seen.clear();
    host.send(json!({ "t": "create", "title": "Secret", "settings": { "waitingRoom": false, "e2ee": true } }));
    let code = host.expect("created")["code"].as_str().unwrap().to_string();
    assert_eq!(call("watchStart", json!({ "code": code })), Err("watch.e2ee".into()));
    assert_eq!(call("recordMeeting", json!({ "code": code, "on": true })), Err("e2ee.off".into()));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn an_invitation_of_a_server_for_this_computer_only_names_this_computer() {
    assert_eq!(mymeet_server::admin::reachable(false), ["127.0.0.1"]);
    assert_eq!(mymeet_server::admin::reachable(true), mymeet_server::admin::addresses());
}
