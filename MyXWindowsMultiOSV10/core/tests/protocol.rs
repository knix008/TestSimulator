//! The engine as programs see it: a standard X client library talks to a server without a screen.
mod common;
use common::*;
use myx_core::host::{HostCmd, HostEvent};
use myx_core::Config;
use std::io::{Read, Write};
use std::net::TcpStream;
use x11rb::connection::Connection;
use x11rb::protocol::shape::{self, ConnectionExt as _};
use x11rb::protocol::xproto::*;
use x11rb::protocol::Event;
use x11rb::wrapper::ConnectionExt as _;

#[test]
fn windows_are_shown_drawn_and_exposed() {
    let rig = Rig::new();
    let c = rig.client();
    let root = c.setup().roots[0].root;
    assert_eq!((c.setup().roots[0].width_in_pixels, c.setup().roots[0].root_depth), (800, 24));
    let w = window(&c, root, (10, 20, 100, 80), aux(0x112233, EventMask::EXPOSURE | EventMask::STRUCTURE_NOTIFY));
    c.map_window(w).unwrap();
    let e = events(&c);
    assert!(matches!(e[0], Event::MapNotify(_)), "{e:?}");
    assert!(matches!(e[1], Event::Expose(x) if (x.width, x.height, x.count) == (100, 80, 0)), "{e:?}");
    assert_eq!(rig.told(|m| if let HostCmd::Show { win, at, .. } = m { Some((*win, at.w, at.h)) } else { None }), (w, 100, 80));
    assert_eq!(pixel(&c, w, 5, 5), 0x112233);
    let g = gc(&c, w, &CreateGCAux::new().foreground(0xff0000));
    c.poly_fill_rectangle(w, g, &[Rectangle { x: 2, y: 2, width: 10, height: 10 }]).unwrap().check().unwrap();
    assert_eq!((pixel(&c, w, 11, 11), pixel(&c, w, 12, 12)), (0xff0000, 0x112233));
}

#[test]
fn children_hide_their_parent() {
    let rig = Rig::new();
    let c = rig.client();
    let root = c.setup().roots[0].root;
    let w = window(&c, root, (0, 0, 100, 100), aux(1, EventMask::EXPOSURE));
    let k = window(&c, w, (20, 20, 30, 30), aux(2, EventMask::EXPOSURE));
    c.map_window(k).unwrap();
    c.map_window(w).unwrap();
    events(&c);
    let g = gc(&c, w, &CreateGCAux::new().foreground(7));
    c.poly_fill_rectangle(w, g, &[Rectangle { x: 0, y: 0, width: 100, height: 100 }]).unwrap();
    assert_eq!((pixel(&c, w, 10, 10), pixel(&c, k, 5, 5)), (7, 2));
    // Moving the child uncovers a part of the parent; the child's content goes along.
    c.poly_fill_rectangle(k, g, &[Rectangle { x: 0, y: 0, width: 1, height: 1 }]).unwrap();
    c.configure_window(k, &ConfigureWindowAux::new().x(60).y(20)).unwrap();
    let e = events(&c);
    assert!(matches!(&e[..], [Event::Expose(x)] if x.window == w && (x.x, x.y, x.width, x.height) == (20, 20, 30, 30)), "{e:?}");
    assert_eq!((pixel(&c, k, 0, 0), pixel(&c, w, 25, 25), pixel(&c, w, 65, 25)), (7, 1, 2));
    c.destroy_window(k).unwrap();
    assert!(matches!(&events(&c)[..], [Event::Expose(x)] if x.x == 60));
    assert_eq!(pixel(&c, w, 65, 25), 1);
}

#[test]
fn copies_report_what_is_missing() {
    let rig = Rig::new();
    let c = rig.client();
    let root = c.setup().roots[0].root;
    let w = window(&c, root, (0, 0, 50, 50), aux(9, EventMask::NO_EVENT));
    c.map_window(w).unwrap();
    let g = gc(&c, w, &CreateGCAux::new().foreground(5));
    c.poly_point(CoordMode::ORIGIN, w, g, &[Point { x: 3, y: 13 }]).unwrap();
    events(&c);
    // Scrolling up by 10: the source is complete, but 10 rows at the bottom come from outside.
    c.copy_area(w, w, g, 0, 10, 0, 0, 50, 40).unwrap();
    assert!(matches!(&events(&c)[..], [Event::NoExposure(_)]));
    assert_eq!(pixel(&c, w, 3, 3), 5);
    c.copy_area(w, w, g, 0, 10, 0, 0, 50, 50).unwrap();
    assert!(matches!(&events(&c)[..], [Event::GraphicsExposure(x)] if (x.y, x.height) == (40, 10)));
    // Between a bitmap and a window.
    let p = c.generate_id().unwrap();
    c.create_pixmap(1, p, w, 8, 1).unwrap();
    let pg = gc(&c, p, &CreateGCAux::new());
    c.put_image(ImageFormat::XY_PIXMAP, p, pg, 8, 1, 0, 0, 0, 1, &[0b0000_0101, 0, 0, 0]).unwrap().check().unwrap();
    c.change_gc(g, &ChangeGCAux::new().foreground(0xaa).background(0xbb)).unwrap();
    c.copy_plane(p, w, g, 0, 0, 0, 0, 8, 1, 1).unwrap().check().unwrap();
    assert_eq!([0, 1, 2].map(|x| pixel(&c, w, x, 0)), [0xaa, 0xbb, 0xaa]);
}

#[test]
fn fonts_and_text() {
    let rig = Rig::new();
    let c = rig.client();
    let root = c.setup().roots[0].root;
    let f = c.generate_id().unwrap();
    c.open_font(f, b"fixed").unwrap().check().unwrap();
    let q = c.query_font(f).unwrap().reply().unwrap();
    assert_eq!((q.font_ascent, q.font_descent, q.max_bounds.character_width), (11, 2, 6));
    let w = window(&c, root, (0, 0, 60, 20), aux(0, EventMask::NO_EVENT));
    c.map_window(w).unwrap();
    let g = gc(&c, w, &CreateGCAux::new().foreground(0xffffff).background(0x80).font(f));
    c.image_text8(w, g, 6, 11, b"H").unwrap().check().unwrap();
    let i = c.get_image(ImageFormat::Z_PIXMAP, w, 0, 0, 18, 13, !0).unwrap().reply().unwrap();
    let px: Vec<u32> = i.data.chunks(4).map(|b| u32::from_le_bytes(b.try_into().unwrap())).collect();
    let count = |v| px.iter().filter(|p| **p == v).count();
    assert_eq!(count(0xffffff) + count(0x80), 6 * 13, "one character cell");
    assert!(count(0xffffff) > 10);
    assert!(c.list_fonts(5, b"*fixed*").unwrap().reply().unwrap().names.len() == 5);
    let bad = c.open_font(c.generate_id().unwrap(), b"nothing-like-it").unwrap().check();
    assert!(format!("{bad:?}").contains("Name"), "{bad:?}");
}

#[test]
fn properties_and_selections() {
    let rig = Rig::new();
    let (a, b) = (rig.client(), rig.client());
    let root = a.setup().roots[0].root;
    let w = window(&a, root, (0, 0, 5, 5), aux(0, EventMask::PROPERTY_CHANGE));
    let name: u32 = AtomEnum::WM_NAME.into();
    a.change_property8(PropMode::REPLACE, w, name, AtomEnum::STRING, b"hello").unwrap();
    a.change_property8(PropMode::APPEND, w, name, AtomEnum::STRING, b" world").unwrap();
    a.sync().unwrap();
    let p = b.get_property(false, w, name, AtomEnum::ANY, 1, 1).unwrap().reply().unwrap();
    assert_eq!((p.value.as_slice(), p.bytes_after), (&b"o wo"[..], 3));
    assert_eq!(events(&a).len(), 2);
    // Copy and paste between two programs.
    a.set_selection_owner(w, AtomEnum::PRIMARY.into(), 0u32).unwrap();
    a.sync().unwrap();
    let v = window(&b, root, (0, 0, 5, 5), aux(0, EventMask::NO_EVENT));
    b.convert_selection(v, AtomEnum::PRIMARY.into(), AtomEnum::STRING.into(), AtomEnum::CUT_BUFFE_R0, 0u32).unwrap();
    b.sync().unwrap();
    let e = events(&a);
    let Some(Event::SelectionRequest(q)) = e.first() else { panic!("{e:?}") };
    assert_eq!((q.owner, q.requestor), (w, v));
    b.set_selection_owner(v, AtomEnum::PRIMARY.into(), 0u32).unwrap();
    b.sync().unwrap();
    assert!(matches!(&events(&a)[..], [Event::SelectionClear(_)]));
}

#[test]
fn pointer_grabs_and_crossings() {
    let rig = Rig::new();
    let c = rig.client();
    let root = c.setup().roots[0].root;
    let all = EventMask::BUTTON_PRESS | EventMask::BUTTON_RELEASE | EventMask::ENTER_WINDOW | EventMask::LEAVE_WINDOW | EventMask::BUTTON_MOTION;
    let w = window(&c, root, (100, 100, 100, 100), aux(0, all));
    let k = window(&c, w, (50, 0, 50, 100), aux(0, EventMask::ENTER_WINDOW));
    c.map_window(k).unwrap();
    c.map_window(w).unwrap();
    c.sync().unwrap();
    rig.ev(HostEvent::Motion { win: Some(w), x: 110, y: 120 });
    let e = events(&c);
    assert!(matches!(&e[..], [Event::EnterNotify(x)] if (x.event, x.event_x, x.event_y) == (w, 10, 20)), "{e:?}");
    // The child does not want buttons: the parent gets them, and keeps the pointer until the release.
    rig.ev(HostEvent::Button { win: Some(w), n: 1, down: true, x: 160, y: 120 });
    let e = events(&c);
    assert!(matches!(&e[..], [Event::LeaveNotify(_), Event::EnterNotify(_), Event::ButtonPress(x)] if (x.event, x.child, x.event_x, u16::from(x.state)) == (w, k, 60, 0)), "{e:?}");
    rig.ev(HostEvent::Motion { win: None, x: 5, y: 5 });
    let e = events(&c);
    assert!(matches!(e.last(), Some(Event::MotionNotify(x)) if (x.event, x.event_x, u16::from(x.state)) == (w, -95, 256)), "{e:?}");
    rig.ev(HostEvent::Button { win: None, n: 1, down: false, x: 5, y: 5 });
    assert!(matches!(events(&c).last(), Some(Event::ButtonRelease(x)) if u16::from(x.state) == 256));
    // An active grab takes clicks anywhere.
    let s = c.grab_pointer(false, w, EventMask::BUTTON_PRESS, GrabMode::ASYNC, GrabMode::ASYNC, 0u32, 0u32, 0u32).unwrap().reply().unwrap();
    assert_eq!(s.status, GrabStatus::SUCCESS);
    rig.told(|m| matches!(m, HostCmd::Grab(true)).then_some(()));
    let other = rig.client();
    let s = other.grab_pointer(false, root, EventMask::BUTTON_PRESS, GrabMode::ASYNC, GrabMode::ASYNC, 0u32, 0u32, 0u32).unwrap().reply().unwrap();
    assert_eq!(s.status, GrabStatus::ALREADY_GRABBED);
    rig.ev(HostEvent::Button { win: None, n: 3, down: true, x: 1, y: 2 });
    assert!(matches!(events(&c).last(), Some(Event::ButtonPress(x)) if (x.event, x.detail, x.root_y) == (w, 3, 2)));
    c.ungrab_pointer(0u32).unwrap();
}

#[test]
fn synchronous_button_grab_is_replayed() {
    let rig = Rig::new();
    let (wm, app) = (rig.client(), rig.client());
    let root = wm.setup().roots[0].root;
    let w = window(&app, root, (0, 0, 100, 100), aux(0, EventMask::BUTTON_PRESS | EventMask::BUTTON_RELEASE));
    app.map_window(w).unwrap();
    app.sync().unwrap();
    wm.grab_button(false, w, EventMask::BUTTON_PRESS, GrabMode::SYNC, GrabMode::ASYNC, 0u32, 0u32, ButtonIndex::M1, ModMask::ANY).unwrap().check().unwrap();
    rig.ev(HostEvent::Button { win: Some(w), n: 1, down: true, x: 5, y: 5 });
    rig.ev(HostEvent::Button { win: Some(w), n: 1, down: false, x: 5, y: 5 });
    let e = events(&wm);
    assert!(matches!(&e[..], [Event::ButtonPress(_)]), "{e:?}");
    assert!(events(&app).is_empty(), "frozen until the manager decides");
    wm.allow_events(Allow::REPLAY_POINTER, 0u32).unwrap();
    wm.sync().unwrap();
    let e = events(&app);
    assert!(matches!(&e[..], [Event::ButtonPress(a), Event::ButtonRelease(_)] if u16::from(a.state) == 0), "{e:?}");
}

#[test]
fn keyboard_follows_the_focus() {
    let rig = Rig::new();
    let c = rig.client();
    let root = c.setup().roots[0].root;
    let w = window(&c, root, (0, 0, 100, 100), aux(0, EventMask::KEY_PRESS | EventMask::KEY_RELEASE | EventMask::FOCUS_CHANGE));
    c.map_window(w).unwrap();
    c.sync().unwrap();
    rig.ev(HostEvent::Focus(Some(w)));
    assert!(matches!(&events(&c)[..], [Event::FocusIn(_)]));
    for (code, down) in [(50, true), (38, true), (38, false), (50, false)] {
        rig.ev(HostEvent::Key { code, down });
    }
    let e = events(&c);
    assert!(matches!(&e[1], Event::KeyPress(x) if (x.detail, u16::from(x.state)) == (38, 1)), "{e:?}");
    let m = c.get_keyboard_mapping(38, 1).unwrap().reply().unwrap();
    assert_eq!(m.keysyms[..2], [b'a' as u32, b'A' as u32]);
    // What is held down when the keyboard goes elsewhere is released first.
    rig.ev(HostEvent::Key { code: 37, down: true });
    rig.ev(HostEvent::Focus(None));
    let e = events(&c);
    assert!(matches!(&e[..], [Event::KeyPress(_), Event::KeyRelease(_), Event::FocusOut(_)]), "{e:?}");
}

#[test]
fn the_computer_manages_the_windows() {
    let rig = Rig::new();
    let c = rig.client();
    let root = c.setup().roots[0].root;
    let w = window(&c, root, (0, 0, 100, 100), aux(3, EventMask::STRUCTURE_NOTIFY | EventMask::EXPOSURE));
    c.change_property8(PropMode::REPLACE, w, AtomEnum::WM_NAME, AtomEnum::STRING, b"Title").unwrap();
    let atom = |n: &str| c.intern_atom(false, n.as_bytes()).unwrap().reply().unwrap().atom;
    let (protocols, delete) = (atom("WM_PROTOCOLS"), atom("WM_DELETE_WINDOW"));
    c.change_property32(PropMode::REPLACE, w, protocols, AtomEnum::ATOM, &[delete]).unwrap();
    c.map_window(w).unwrap();
    events(&c);
    assert_eq!(rig.told(|m| if let HostCmd::Show { info, placed, .. } = m { Some((info.title.clone(), *placed)) } else { None }), ("Title".into(), false));
    let utf8 = atom("UTF8_STRING");
    c.change_property8(PropMode::REPLACE, w, atom("_NET_WM_NAME"), utf8, "한글 제목".as_bytes()).unwrap();
    c.sync().unwrap();
    assert_eq!(rig.told(|m| if let HostCmd::Info(_, i) = m { Some(i.title.clone()) } else { None }), "한글 제목");
    // The user moves and resizes it.
    rig.ev(HostEvent::Moved { win: w, x: 50, y: 60 });
    rig.ev(HostEvent::Resized { win: w, w: 150, h: 100 });
    let e = events(&c);
    assert!(matches!(&e[0], Event::ConfigureNotify(x) if (x.x, x.y) == (50, 60)), "{e:?}");
    assert!(matches!(&e[1], Event::ConfigureNotify(x) if (x.width, x.height) == (150, 100)), "{e:?}");
    assert!(matches!(&e[2], Event::Expose(x) if x.width == 150), "{e:?}");
    assert_eq!(pixel(&c, w, 149, 99), 3);
    // The program resizes itself.
    c.configure_window(w, &ConfigureWindowAux::new().width(70)).unwrap();
    c.sync().unwrap();
    assert_eq!(rig.told(|m| if let HostCmd::Configure { at, .. } = m { Some((at.x, at.w)) } else { None }), (50, 70));
    events(&c);
    rig.ev(HostEvent::Close(w));
    assert!(matches!(&events(&c)[..], [Event::ClientMessage(m)] if m.data.as_data32()[0] == delete));
}

#[test]
fn programs_leave_nothing_behind() {
    let rig = Rig::new();
    let (c, other) = (rig.client(), rig.client());
    let root = c.setup().roots[0].root;
    let w = window(&c, root, (0, 0, 10, 10), aux(0, EventMask::NO_EVENT));
    c.map_window(w).unwrap();
    c.sync().unwrap();
    assert_eq!(rig.h.clients().iter().map(|c| c.windows).sum::<usize>(), 1);
    drop(c);
    assert_eq!(rig.told(|m| if let HostCmd::Hide(w) = m { Some(*w) } else { None }), w);
    assert!(other.get_geometry(w).unwrap().reply().is_err());
    assert_eq!(rig.h.clients().len(), 1);
}

#[test]
fn shapes_cut_windows() {
    let rig = Rig::new();
    let c = rig.client();
    let root = c.setup().roots[0].root;
    let w = window(&c, root, (0, 0, 40, 40), aux(1, EventMask::NO_EVENT));
    let k = window(&c, w, (0, 0, 40, 40), aux(2, EventMask::NO_EVENT));
    c.map_window(k).unwrap();
    c.map_window(w).unwrap();
    let hole = [Rectangle { x: 10, y: 10, width: 5, height: 5 }];
    c.shape_rectangles(shape::SO::SUBTRACT, shape::SK::BOUNDING, ClipOrdering::UNSORTED, k, 0, 0, &hole).unwrap().check().unwrap();
    assert_eq!((pixel(&c, w, 12, 12), pixel(&c, w, 20, 20)), (1, 2));
    c.shape_rectangles(shape::SO::SET, shape::SK::BOUNDING, ClipOrdering::UNSORTED, w, 0, 0, &hole).unwrap().check().unwrap();
    assert_eq!(rig.told(|m| if let HostCmd::Shape(_, Some(r)) = m { Some(r.len()) } else { None }), 1);
    assert!(c.shape_query_extents(w).unwrap().reply().unwrap().bounding_shaped);
}

/// The opening of a connection by hand; returns the first byte of the answer.
fn greet(s: &mut TcpStream, msb: bool, name: &[u8], data: &[u8]) -> (u8, Vec<u8>) {
    let n = |v: u16| if msb { v.to_be_bytes() } else { v.to_le_bytes() };
    let mut b = vec![if msb { b'B' } else { b'l' }, 0];
    for v in [11, 0, name.len() as u16, data.len() as u16, 0] {
        b.extend(n(v));
    }
    for part in [name, data] {
        b.extend(part);
        b.resize(b.len().next_multiple_of(4), 0);
    }
    s.write_all(&b).unwrap();
    let mut head = [0; 8];
    s.read_exact(&mut head).unwrap();
    let len = if msb { u16::from_be_bytes([head[6], head[7]]) } else { u16::from_le_bytes([head[6], head[7]]) };
    let mut rest = vec![0; len as usize * 4];
    s.read_exact(&mut rest).unwrap();
    (head[0], rest)
}

#[test]
fn the_cookie_is_checked() {
    let rig = Rig::with(Config { cookie: Some(vec![7; 16]), ..Default::default() });
    assert_eq!(greet(&mut rig.raw(), false, b"", b"").0, 0);
    assert_eq!(greet(&mut rig.raw(), false, b"MIT-MAGIC-COOKIE-1", &[8; 16]).0, 0);
    assert_eq!(greet(&mut rig.raw(), false, b"MIT-MAGIC-COOKIE-1", &[7; 16]).0, 1);
}

#[test]
fn big_endian_programs() {
    let rig = Rig::new();
    let mut s = rig.raw();
    let (ok, setup) = greet(&mut s, true, b"", b"");
    assert_eq!((ok, &setup[..4]), (1, &12_101_000u32.to_be_bytes()[..]));
    // GetGeometry of the root: opcode 14, two words.
    s.write_all(&[14, 0, 0, 2, 0, 0, 0, 0x40]).unwrap();
    let mut r = [0; 32];
    s.read_exact(&mut r).unwrap();
    assert_eq!((r[0], r[1], [r[2], r[3]], [r[16], r[17]]), (1, 24, [0, 1], 800u16.to_be_bytes()));
}

#[test]
fn nonsense_does_not_stop_the_server() {
    let rig = Rig::new();
    let good = rig.client();
    let root = good.setup().roots[0].root;
    let mut seed = 0x2545_f491_4f6c_dd1du64;
    let mut rnd = move |n: u32| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed >> 16) as u32 % n
    };
    for round in 0..12 {
        let mut s = rig.raw();
        let (_, setup) = greet(&mut s, false, b"", b"");
        let base = u32::from_le_bytes(setup[4..8].try_into().unwrap());
        let mut reader = s.try_clone().unwrap();
        std::thread::spawn(move || std::io::copy(&mut reader, &mut std::io::sink()));
        let mut b = Vec::new();
        for i in 0..4000u32 {
            // Some real objects first, so that the rest has something to hit.
            let op = match i % 40 {
                0 => 1,
                1 => 8,
                2 => 53,
                3 => 55,
                4 => 45,
                _ => rnd(131) as u8,
            };
            // Not: grabbing the server, killing others, leaving resources behind.
            if [36, 112, 113].contains(&op) {
                continue;
            }
            let id = |r: u32| base + r % 60;
            let mut body: Vec<u32> = (0..rnd(14))
                .map(|_| match rnd(6) {
                    0 | 1 => id(rnd(60)),
                    2 => rnd(1 << 16) | rnd(1 << 16) << 16,
                    3 => rnd(64) | rnd(64) << 16,
                    4 => root,
                    _ => rnd(8),
                })
                .collect();
            match op {
                1 => body = vec![id(rnd(60)), if rnd(2) == 0 { root } else { id(rnd(60)) }, rnd(50), rnd(300) + 1 | (rnd(300) + 1) << 16, rnd(4) | 1 << 16, 0, 0x802, rnd(1 << 24), rnd(1 << 25) & !0x140000],
                53 => body = vec![id(rnd(60)), root, rnd(200) + 1 | (rnd(200) + 1) << 16],
                55 => body = vec![id(rnd(60)), root, 0x14, rnd(1 << 24), rnd(20)],
                45 => body = vec![id(rnd(60)), 5, u32::from_le_bytes(*b"fixe"), b'd' as u32],
                _ => {}
            }
            let arg = match op {
                53 => [1, 8, 24][rnd(3) as usize],
                1 => 24,
                _ => rnd(12) as u8,
            };
            b.extend([op, arg]);
            b.extend((body.len() as u16 + 1).to_le_bytes());
            body.iter().for_each(|w| b.extend(w.to_le_bytes()));
        }
        s.write_all(&b).unwrap();
        rig.ev(HostEvent::Motion { win: None, x: round, y: 3 });
        let _ = s.shutdown(std::net::Shutdown::Write);
        assert!(good.get_geometry(root).unwrap().reply().is_ok(), "the server stopped in round {round}");
    }
}

#[test]
fn a_restart_with_programs_connected_takes_the_same_port() {
    let cfg = Config { display: 96, ..Default::default() };
    let run = || myx_core::start(cfg.clone(), std::sync::Arc::new(|_| {}), |_| Box::new(myx_core::host::Headless::new(800, 600)));
    let mut server = run().expect("the first start");
    for turn in 0..5 {
        let mut programs: Vec<TcpStream> = (0..8).map(|_| TcpStream::connect(("127.0.0.1", 6096)).unwrap()).collect();
        for p in &mut programs[..7] {
            assert_eq!(greet(p, false, b"", b"").0, 1);
        }
        server.stop();
        server = run().unwrap_or_else(|e| panic!("start {turn}: {e}"));
    }
    server.stop();
}
