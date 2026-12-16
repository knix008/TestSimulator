//! The protocol's extensions, as a standard X client library uses them.
mod common;
use common::*;
use myx_core::host::{Clip, HostCmd, HostEvent, Look, Monitor, Screen};
use myx_core::region::Rect;
use myx_core::Config;
use std::time::{Duration, Instant};
use x11rb::connection::Connection;
use x11rb::protocol::composite::{ConnectionExt as _, Redirect};
use x11rb::protocol::damage::{ConnectionExt as _, ReportLevel};
use x11rb::protocol::dbe::ConnectionExt as _;
use x11rb::protocol::glx::ConnectionExt as _;
use x11rb::protocol::present::{self, ConnectionExt as _};
use x11rb::protocol::randr::{self, ConnectionExt as _};
use x11rb::protocol::render::{self, ConnectionExt as _, PictOp};
use x11rb::protocol::sync::{self, ConnectionExt as _};
use x11rb::protocol::xfixes::{self, ConnectionExt as _};
use x11rb::protocol::xinerama::ConnectionExt as _;
use x11rb::protocol::xinput::{self, ConnectionExt as _};
use x11rb::protocol::xkb::{self, ConnectionExt as _};
use x11rb::protocol::xproto::*;
use x11rb::protocol::xtest::ConnectionExt as _;
use x11rb::protocol::Event;
use x11rb::rust_connection::RustConnection;
use x11rb::wrapper::ConnectionExt as _;

fn root(c: &RustConnection) -> u32 {
    c.setup().roots[0].root
}
/// The next event `f` takes, within five seconds.
fn wait<T>(c: &RustConnection, f: impl Fn(&Event) -> Option<T>) -> T {
    let t = Instant::now();
    let mut seen = vec![];
    c.flush().unwrap();
    loop {
        while let Some(e) = c.poll_for_event().unwrap() {
            if let Some(v) = f(&e) {
                return v;
            }
            seen.push(e);
        }
        assert!(t.elapsed() < Duration::from_secs(5), "the event did not come; seen: {seen:?}");
        std::thread::sleep(Duration::from_millis(5));
    }
}
fn atom(c: &RustConnection, n: &str) -> u32 {
    c.intern_atom(false, n.as_bytes()).unwrap().reply().unwrap().atom
}
fn shown(rig: &Rig, c: &RustConnection, mask: EventMask) -> u32 {
    let w = window(c, root(c), (100, 100, 200, 150), aux(0xffffff, mask | EventMask::STRUCTURE_NOTIFY));
    c.map_window(w).unwrap();
    wait(c, |e| matches!(e, Event::MapNotify(_)).then_some(()));
    rig.ev(HostEvent::Focus(Some(w)));
    w
}
fn format(c: &RustConnection, depth: u8, alpha: u16) -> u32 {
    let f = c.render_query_pict_formats().unwrap().reply().unwrap();
    f.formats.iter().find(|f| f.depth == depth && f.direct.alpha_mask == alpha && (depth < 24 || f.direct.red_shift == 16)).unwrap().id
}

#[test]
fn every_extension_answers() {
    let rig = Rig::new();
    let c = rig.client();
    let all: Vec<String> = c.list_extensions().unwrap().reply().unwrap().names.iter().map(|n| String::from_utf8_lossy(&n.name).into()).collect();
    for n in ["BIG-REQUESTS", "Composite", "DAMAGE", "DOUBLE-BUFFER", "GLX", "Generic Event Extension", "Present", "RANDR", "RENDER", "SHAPE", "SYNC", "XC-MISC", "XFIXES", "XINERAMA", "XInputExtension", "XKEYBOARD", "XTEST"] {
        assert!(all.iter().any(|a| a == n), "{n} is missing");
        assert!(c.query_extension(n.as_bytes()).unwrap().reply().unwrap().present, "{n}");
    }
    assert_eq!(c.render_query_version(0, 11).unwrap().reply().unwrap().minor_version, 11);
    assert_eq!(c.randr_query_version(1, 5).unwrap().reply().unwrap().minor_version, 5);
    assert_eq!(c.glx_query_version(1, 4).unwrap().reply().unwrap().minor_version, 4);
    assert!(c.glx_get_fb_configs(0).unwrap().reply().unwrap().num_fb_configs > 0);
    assert_eq!(c.xinput_xi_query_version(2, 3).unwrap().reply().unwrap().major_version, 2);
    // A request of an extension that is wrong is answered with that extension's error, and nothing breaks.
    assert!(c.render_free_picture(1).unwrap().check().is_err());
    c.sync().unwrap();
}

#[test]
fn render_blends_and_clips() {
    let rig = Rig::new();
    let c = rig.client();
    let w = shown(&rig, &c, EventMask::NO_EVENT);
    let p = c.generate_id().unwrap();
    c.render_create_picture(p, w, format(&c, 24, 0), &Default::default()).unwrap().check().unwrap();
    let red = render::Color { red: 0x8000, green: 0, blue: 0, alpha: 0x8000 };
    c.render_fill_rectangles(PictOp::OVER, p, red, &[Rectangle { x: 0, y: 0, width: 10, height: 10 }]).unwrap().check().unwrap();
    assert_eq!((pixel(&c, w, 5, 5), pixel(&c, w, 10, 10)), (0xff7f7f, 0xffffff));
    c.render_set_picture_clip_rectangles(p, 0, 0, &[Rectangle { x: 20, y: 0, width: 5, height: 5 }]).unwrap();
    let green = render::Color { red: 0, green: 0xffff, blue: 0, alpha: 0xffff };
    c.render_fill_rectangles(PictOp::SRC, p, green, &[Rectangle { x: 18, y: 0, width: 20, height: 20 }]).unwrap().check().unwrap();
    assert_eq!((pixel(&c, w, 19, 1), pixel(&c, w, 21, 1), pixel(&c, w, 25, 1)), (0xffffff, 0x00ff00, 0xffffff));
    // A linear gradient from black to white.
    let g = c.generate_id().unwrap();
    let at = |x: i32| render::Pointfix { x: x << 16, y: 0 };
    let color = |v: u16| render::Color { red: v, green: v, blue: v, alpha: 0xffff };
    c.render_create_linear_gradient(g, at(0), at(100), &[0, 1 << 16], &[color(0), color(0xffff)]).unwrap().check().unwrap();
    c.render_set_picture_clip_rectangles(p, 0, 0, &[Rectangle { x: 0, y: 0, width: 200, height: 150 }]).unwrap();
    c.render_composite(PictOp::SRC, g, 0u32, p, 0, 0, 0, 0, 0, 50, 100, 10).unwrap().check().unwrap();
    let mid = pixel(&c, w, 50, 55) & 255;
    assert!((125..=131).contains(&mid), "{mid}");
}

#[test]
fn redirected_windows_and_damage() {
    let rig = Rig::new();
    let c = rig.client();
    c.composite_query_version(0, 4).unwrap().reply().unwrap();
    c.damage_query_version(1, 1).unwrap().reply().unwrap();
    let w = shown(&rig, &c, EventMask::NO_EVENT);
    c.composite_redirect_window(w, Redirect::AUTOMATIC).unwrap().check().unwrap();
    let p = c.generate_id().unwrap();
    c.composite_name_window_pixmap(w, p).unwrap().check().unwrap();
    assert_eq!(pixel(&c, p, 1, 1), 0xffffff);
    let d = c.generate_id().unwrap();
    c.damage_create(d, w, ReportLevel::NON_EMPTY).unwrap().check().unwrap();
    let g = gc(&c, w, &CreateGCAux::new().foreground(5));
    c.poly_fill_rectangle(w, g, &[Rectangle { x: 3, y: 4, width: 10, height: 11 }]).unwrap();
    wait(&c, |e| matches!(e, Event::DamageNotify(n) if n.damage == d).then_some(()));
    let r = c.generate_id().unwrap();
    c.xfixes_query_version(5, 0).unwrap().reply().unwrap();
    c.xfixes_create_region(r, &[]).unwrap().check().unwrap();
    c.damage_subtract(d, 0u32, r).unwrap().check().unwrap();
    let got = c.xfixes_fetch_region(r).unwrap().reply().unwrap();
    assert!(got.rectangles.iter().any(|q| q.x <= 3 && q.y <= 4 && q.x + q.width as i16 >= 13), "{got:?}");
    assert_eq!(pixel(&c, p, 4, 5), 5);
}

#[test]
fn selections_are_watched_and_regions_combined() {
    let rig = Rig::new();
    let (a, b) = (rig.client(), rig.client());
    a.xfixes_query_version(5, 0).unwrap().reply().unwrap();
    let sel = atom(&a, "CLIPBOARD");
    a.xfixes_select_selection_input(root(&a), sel, xfixes::SelectionEventMask::SET_SELECTION_OWNER).unwrap().check().unwrap();
    let w = window(&b, root(&b), (0, 0, 5, 5), aux(0, EventMask::NO_EVENT));
    b.set_selection_owner(w, sel, x11rb::CURRENT_TIME).unwrap().check().unwrap();
    assert_eq!(wait(&a, |e| if let Event::XfixesSelectionNotify(n) = e { Some(n.owner) } else { None }), w);
    let (x, y) = (a.generate_id().unwrap(), a.generate_id().unwrap());
    let r = |x, w| Rectangle { x, y: 0, width: w, height: 10 };
    a.xfixes_create_region(x, &[r(0, 10)]).unwrap();
    a.xfixes_create_region(y, &[r(5, 10)]).unwrap();
    a.xfixes_intersect_region(x, y, x).unwrap().check().unwrap();
    assert_eq!(a.xfixes_fetch_region(x).unwrap().reply().unwrap().rectangles.iter().map(|q| (q.x, q.y, q.width, q.height)).collect::<Vec<_>>(), [(5, 0, 5, 10)]);
}

#[test]
fn sync_waits_for_counters_and_fences() {
    let rig = Rig::new();
    let (a, b) = (rig.client(), rig.client());
    a.sync_initialize(3, 1).unwrap().reply().unwrap();
    let n = a.generate_id().unwrap();
    let v = |lo| sync::Int64 { hi: 0, lo };
    a.sync_create_counter(n, v(0)).unwrap().check().unwrap();
    let cond = sync::Waitcondition { trigger: sync::Trigger { counter: n, wait_type: sync::VALUETYPE::ABSOLUTE, wait_value: v(3), test_type: sync::TESTTYPE::POSITIVE_COMPARISON }, event_threshold: v(0) };
    a.sync_await_(&[cond]).unwrap();
    let later = a.get_input_focus().unwrap();
    a.flush().unwrap();
    std::thread::sleep(Duration::from_millis(50));
    assert!(a.poll_for_event().unwrap().is_none());
    b.sync_set_counter(n, v(3)).unwrap().check().unwrap();
    later.reply().unwrap();
    let f = a.generate_id().unwrap();
    a.sync_create_fence(root(&a), f, false).unwrap().check().unwrap();
    assert!(!a.sync_query_fence(f).unwrap().reply().unwrap().triggered);
    a.sync_trigger_fence(f).unwrap();
    assert!(a.sync_query_fence(f).unwrap().reply().unwrap().triggered);
}

#[test]
fn monitors_come_and_go() {
    let rig = Rig::new();
    let c = rig.client();
    c.randr_select_input(root(&c), randr::NotifyMask::SCREEN_CHANGE | randr::NotifyMask::CRTC_CHANGE).unwrap().check().unwrap();
    let m = |name: &str, x, w, primary| Monitor { name: name.into(), at: Rect::new(x, 0, w, 1000), work: Rect::new(x, 0, w, 960), primary };
    rig.ev(HostEvent::Screen(Screen { w: 3000, h: 1000, dpi: 120 }, vec![m("DISPLAY1", 0, 1800, true), m("DISPLAY2", 1800, 1200, false)]));
    assert_eq!(wait(&c, |e| if let Event::RandrScreenChangeNotify(n) = e { Some((n.width, n.height)) } else { None }), (3000, 1000));
    let got = c.randr_get_monitors(root(&c), true).unwrap().reply().unwrap().monitors;
    assert_eq!(got.iter().map(|m| (m.primary, m.x, m.width)).collect::<Vec<_>>(), [(true, 0, 1800), (false, 1800, 1200)]);
    let old = c.xinerama_query_screens().unwrap().reply().unwrap().screen_info;
    assert_eq!(old.iter().map(|s| (s.x_org, s.width)).collect::<Vec<_>>(), [(0, 1800), (1800, 1200)]);
    assert_eq!(c.get_geometry(root(&c)).unwrap().reply().unwrap().width, 3000);
    let res = c.randr_get_screen_resources_current(root(&c)).unwrap().reply().unwrap();
    assert_eq!((res.crtcs.len(), res.outputs.len()), (2, 2));
}

#[test]
fn second_input_protocol() {
    let rig = Rig::new();
    let c = rig.client();
    c.xinput_xi_query_version(2, 2).unwrap().reply().unwrap();
    let devices = c.xinput_xi_query_device(0u16).unwrap().reply().unwrap().infos;
    assert!(devices.len() >= 4, "{devices:?}");
    let w = shown(&rig, &c, EventMask::BUTTON_PRESS | EventMask::KEY_PRESS);
    let mask = xinput::XIEventMask::BUTTON_PRESS | xinput::XIEventMask::MOTION | xinput::XIEventMask::KEY_PRESS;
    c.xinput_xi_select_events(w, &[xinput::EventMask { deviceid: 1, mask: vec![mask] }]).unwrap().check().unwrap();
    rig.ev(HostEvent::Motion { win: Some(w), x: 110, y: 120 });
    rig.ev(HostEvent::Button { win: Some(w), n: 1, down: true, x: 110, y: 120 });
    let b = wait(&c, |e| match e {
        Event::XinputButtonPress(p) => Some((p.detail, p.event_x >> 16, p.event_y >> 16)),
        Event::ButtonPress(_) => panic!("the old event came although the new one is wanted"),
        _ => None,
    });
    assert_eq!(b, (1, 10, 20));
    rig.ev(HostEvent::Button { win: Some(w), n: 1, down: false, x: 110, y: 120 });
    rig.ev(HostEvent::Key { code: 38, down: true });
    assert_eq!(wait(&c, |e| if let Event::XinputKeyPress(p) = e { Some(p.detail) } else { None }), 38);
}

#[test]
fn keyboard_extension_gives_its_tables() {
    let rig = Rig::new();
    let c = rig.client();
    assert!(c.xkb_use_extension(1, 0).unwrap().reply().unwrap().supported);
    let core = xkb::ID::USE_CORE_KBD.into();
    let all = xkb::MapPart::KEY_TYPES | xkb::MapPart::KEY_SYMS | xkb::MapPart::MODIFIER_MAP;
    let none = xkb::MapPart::from(0u16);
    let m = c.xkb_get_map(core, all, none, 0, 0, 0, 0, 0, 0, 0, 0, 0u16.into(), 0, 0, 0, 0, 0, 0).unwrap().reply().unwrap();
    let syms = m.map.syms_rtrn.unwrap();
    let a = &syms[38 - m.first_key_sym as usize];
    assert_eq!(a.syms[..2], [0x61, 0x41]);
    assert_eq!(c.xkb_get_state(core).unwrap().reply().unwrap().locked_mods, ModMask::from(0u16));
}

#[test]
fn presented_pixmaps_and_double_buffers() {
    let rig = Rig::new();
    let c = rig.client();
    c.present_query_version(1, 2).unwrap().reply().unwrap();
    let w = shown(&rig, &c, EventMask::NO_EVENT);
    let p = c.generate_id().unwrap();
    c.create_pixmap(24, p, w, 200, 150).unwrap();
    let g = gc(&c, p, &CreateGCAux::new().foreground(0x77));
    c.poly_fill_rectangle(p, g, &[Rectangle { x: 0, y: 0, width: 200, height: 150 }]).unwrap();
    let id = c.generate_id().unwrap();
    c.present_select_input(id, w, present::EventMask::COMPLETE_NOTIFY | present::EventMask::IDLE_NOTIFY).unwrap().check().unwrap();
    c.present_pixmap(w, p, 9, 0u32, 0u32, 0, 0, 0u32, 0u32, 0u32, 0, 0, 0, 0, &[]).unwrap().check().unwrap();
    assert_eq!(wait(&c, |e| if let Event::PresentCompleteNotify(n) = e { Some(n.serial) } else { None }), 9);
    assert_eq!(pixel(&c, w, 100, 100), 0x77);
    // What was painted on a pixmap is known too (clocks and eyes show only those parts of it).
    c.xfixes_query_version(5, 0).unwrap().reply().unwrap();
    c.damage_query_version(1, 1).unwrap().reply().unwrap();
    let (d, parts) = (c.generate_id().unwrap(), c.generate_id().unwrap());
    c.damage_create(d, p, ReportLevel::NON_EMPTY).unwrap().check().unwrap();
    c.xfixes_create_region(parts, &[]).unwrap().check().unwrap();
    c.change_gc(g, &ChangeGCAux::new().foreground(0x55)).unwrap();
    c.poly_fill_rectangle(p, g, &[Rectangle { x: 10, y: 20, width: 30, height: 40 }]).unwrap();
    c.damage_subtract(d, 0u32, parts).unwrap().check().unwrap();
    let r = c.xfixes_fetch_region(parts).unwrap().reply().unwrap();
    assert_eq!((r.extents.x, r.extents.y, r.extents.width, r.extents.height), (10, 20, 30, 40));
    c.present_pixmap(w, p, 10, 0u32, parts, 0, 0, 0u32, 0u32, 0u32, 0, 0, 0, 0, &[]).unwrap().check().unwrap();
    assert_eq!((pixel(&c, w, 15, 25), pixel(&c, w, 100, 100)), (0x55, 0x77));
    let b = c.generate_id().unwrap();
    c.dbe_allocate_back_buffer(w, b, 0).unwrap().check().unwrap();
    c.change_gc(g, &ChangeGCAux::new().foreground(0x99)).unwrap();
    c.poly_fill_rectangle(b, g, &[Rectangle { x: 0, y: 0, width: 200, height: 150 }]).unwrap();
    assert_eq!(pixel(&c, w, 100, 100), 0x77);
    c.dbe_swap_buffers(&[x11rb::protocol::dbe::SwapInfo { window: w, swap_action: 1u8.into() }]).unwrap().check().unwrap();
    assert_eq!(pixel(&c, w, 100, 100), 0x99);
}

#[test]
fn test_extension_presses_keys() {
    let rig = Rig::new();
    let c = rig.client();
    let w = shown(&rig, &c, EventMask::KEY_PRESS);
    c.set_input_focus(InputFocus::PARENT, w, x11rb::CURRENT_TIME).unwrap().check().unwrap();
    c.xtest_fake_input(KEY_PRESS_EVENT, 38, 0, 0, 0, 0, 0).unwrap().check().unwrap();
    assert_eq!(wait(&c, |e| if let Event::KeyPress(p) = e { Some(p.detail) } else { None }), 38);
    c.xtest_fake_input(KEY_RELEASE_EVENT, 38, 0, 0, 0, 0, 0).unwrap().check().unwrap();
}

#[test]
fn text_of_an_input_method_arrives_as_keys() {
    let rig = Rig::new();
    let c = rig.client();
    let w = shown(&rig, &c, EventMask::KEY_PRESS);
    c.set_input_focus(InputFocus::PARENT, w, x11rb::CURRENT_TIME).unwrap().check().unwrap();
    rig.ev(HostEvent::Text("한a€".into()));
    let mut got = vec![];
    while got.len() < 3 {
        let code = wait(&c, |e| if let Event::KeyPress(p) = e { Some(p.detail) } else { None });
        got.push(c.get_keyboard_mapping(code, 1).unwrap().reply().unwrap().keysyms[0]);
    }
    assert_eq!(got, [0x0100_d55c, 0x61, 0x20ac]);
}

/// A program that copies: answers one request after the other until `done`.
fn serve_copies(c: &RustConnection, sel: &str, kinds: &[(&str, &[u8])], done: impl Fn() -> bool) {
    let w = window(c, root(c), (0, 0, 5, 5), aux(0, EventMask::NO_EVENT));
    let s = atom(c, sel);
    c.set_selection_owner(w, s, x11rb::CURRENT_TIME).unwrap().check().unwrap();
    let (targets, kinds): (u32, Vec<(u32, &[u8])>) = (atom(c, "TARGETS"), kinds.iter().map(|(k, v)| (atom(c, k), *v)).collect());
    let t = Instant::now();
    while !done() {
        assert!(t.elapsed() < Duration::from_secs(5), "the computer did not get it");
        let Some(Event::SelectionRequest(r)) = c.poll_for_event().unwrap() else {
            std::thread::sleep(Duration::from_millis(3));
            continue;
        };
        if r.target == targets {
            c.change_property32(PropMode::REPLACE, r.requestor, r.property, AtomEnum::ATOM, &kinds.iter().map(|k| k.0).collect::<Vec<_>>()).unwrap();
        } else {
            let v = kinds.iter().find(|k| k.0 == r.target).unwrap().1;
            c.change_property8(PropMode::REPLACE, r.requestor, r.property, r.target, v).unwrap();
        }
        let e = SelectionNotifyEvent { response_type: SELECTION_NOTIFY_EVENT, sequence: 0, time: r.time, requestor: r.requestor, selection: r.selection, target: r.target, property: r.property };
        c.send_event(false, r.requestor, EventMask::NO_EVENT, e).unwrap();
        c.flush().unwrap();
    }
}

#[test]
fn copies_go_both_ways() {
    let rig = Rig::with(Config { clipboard: 1, ..Default::default() });
    let c = rig.client();
    let w = window(&c, root(&c), (0, 0, 5, 5), aux(0, EventMask::NO_EVENT));
    rig.ev(HostEvent::Clipboard(Clip { text: Some("가나\nb".into()), png: None }));
    let sel = atom(&c, "CLIPBOARD");
    let prop = atom(&c, "HERE");
    let t = Instant::now();
    while c.get_selection_owner(sel).unwrap().reply().unwrap().owner == 0 {
        assert!(t.elapsed() < Duration::from_secs(5));
    }
    let utf = atom(&c, "UTF8_STRING");
    c.convert_selection(w, sel, utf, prop, x11rb::CURRENT_TIME).unwrap();
    assert_eq!(wait(&c, |e| if let Event::SelectionNotify(n) = e { Some(n.property) } else { None }), prop);
    assert_eq!(c.get_property(true, w, prop, utf, 0, 99).unwrap().reply().unwrap().value, "가나\nb".as_bytes());
    // And back: text first, then a picture.
    let copied = |want: Clip| move |rig: &Rig| rig.host.log.lock().unwrap().iter().any(|m| matches!(m, HostCmd::Clipboard(c) if *c == want));
    let text = copied(Clip { text: Some("한글 text".into()), png: None });
    serve_copies(&c, "CLIPBOARD", &[("UTF8_STRING", "한글 text".as_bytes())], || text(&rig));
    let picture = copied(Clip { text: None, png: Some(b"\x89PNG".to_vec()) });
    serve_copies(&c, "CLIPBOARD", &[("image/png", b"\x89PNG")], || picture(&rig));
    // What is only selected stays in the programs.
    c.set_selection_owner(w, AtomEnum::PRIMARY.into(), x11rb::CURRENT_TIME).unwrap().check().unwrap();
    assert!(!events(&c).iter().any(|e| matches!(e, Event::SelectionRequest(_))));
}

#[test]
fn a_whole_desktop_in_one_window() {
    let rig = Rig::with(Config { desktop: Some((640, 480, "Desk".into())), ..Default::default() });
    let c = rig.client();
    let r = root(&c);
    assert_eq!((c.setup().roots[0].width_in_pixels, c.setup().roots[0].height_in_pixels), (640, 480));
    assert_eq!(rig.told(|m| if let HostCmd::Show { win, info, at, .. } = m { Some((*win, info.title.clone(), at.w)) } else { None }), (r, "Desk".into(), 640));
    // The desktop's own window manager takes care of the windows.
    c.change_window_attributes(r, &ChangeWindowAttributesAux::new().event_mask(EventMask::SUBSTRUCTURE_REDIRECT | EventMask::SUBSTRUCTURE_NOTIFY | EventMask::STRUCTURE_NOTIFY)).unwrap().check().unwrap();
    let p = rig.client();
    let w = window(&p, r, (30, 40, 50, 60), aux(0xff, EventMask::BUTTON_PRESS));
    p.map_window(w).unwrap();
    p.flush().unwrap();
    assert_eq!(wait(&c, |e| if let Event::MapRequest(m) = e { Some(m.window) } else { None }), w);
    c.map_window(w).unwrap().check().unwrap();
    // Its content lies in the one picture, and clicks find it.
    assert_eq!(pixel(&c, r, 31, 41), 0xff);
    rig.ev(HostEvent::Button { win: Some(r), n: 1, down: true, x: 35, y: 45 });
    assert_eq!(wait(&p, |e| if let Event::ButtonPress(b) = e { Some((b.event, b.event_x)) } else { None }), (w, 5));
    rig.ev(HostEvent::Button { win: Some(r), n: 1, down: false, x: 35, y: 45 });
    c.randr_select_input(r, randr::NotifyMask::SCREEN_CHANGE).unwrap().check().unwrap();
    rig.ev(HostEvent::Resized { win: r, w: 800, h: 600 });
    assert_eq!(wait(&c, |e| if let Event::RandrScreenChangeNotify(n) = e { Some((n.width, n.height)) } else { None }), (800, 600));
    assert_eq!(c.get_geometry(r).unwrap().reply().unwrap().width, 800);
    assert_eq!(pixel(&c, r, 31, 41), 0xff);
}

#[test]
fn window_manager_hints_reach_the_host() {
    let rig = Rig::new();
    let c = rig.client();
    let w = shown(&rig, &c, EventMask::PROPERTY_CHANGE);
    let (state, full) = (atom(&c, "_NET_WM_STATE"), atom(&c, "_NET_WM_STATE_FULLSCREEN"));
    let e = ClientMessageEvent::new(32, w, state, [1, full, 0, 1, 0]);
    c.send_event(false, root(&c), EventMask::SUBSTRUCTURE_REDIRECT | EventMask::SUBSTRUCTURE_NOTIFY, e).unwrap().check().unwrap();
    assert!(rig.told(|m| if let HostCmd::State { full, .. } = m { Some(*full) } else { None }));
    assert_eq!(c.get_property(false, w, state, AtomEnum::ATOM, 0, 9).unwrap().reply().unwrap().value32().unwrap().collect::<Vec<_>>(), [full]);
    let e = ClientMessageEvent::new(32, w, atom(&c, "_NET_WM_MOVERESIZE"), [110, 110, 8, 1, 1]);
    c.send_event(false, root(&c), EventMask::SUBSTRUCTURE_REDIRECT | EventMask::SUBSTRUCTURE_NOTIFY, e).unwrap().check().unwrap();
    assert_eq!(rig.told(|m| if let HostCmd::Drag { win, edge } = m { Some((*win, *edge)) } else { None }), (w, 8));
    let supported = c.get_property(false, root(&c), atom(&c, "_NET_SUPPORTED"), AtomEnum::ATOM, 0, 999).unwrap().reply().unwrap();
    assert!(supported.value32().unwrap().any(|a| a == full));
}

#[test]
fn the_theme_reaches_the_programs_and_the_host() {
    let rig = Rig::new();
    let c = rig.client();
    let (r, sel, prop) = (root(&c), atom(&c, "_XSETTINGS_S0"), atom(&c, "_XSETTINGS_SETTINGS"));
    c.change_window_attributes(r, &ChangeWindowAttributesAux::new().event_mask(EventMask::STRUCTURE_NOTIFY)).unwrap().check().unwrap();
    let resources = || String::from_utf8(c.get_property(false, r, AtomEnum::RESOURCE_MANAGER, AtomEnum::STRING, 0, 9999).unwrap().reply().unwrap().value).unwrap();
    let name = |w| {
        let b = c.get_property(false, w, prop, prop, 0, 9999).unwrap().reply().unwrap().value;
        // Order, serial, number; kind, length, name, serial, length, value.
        assert_eq!((b[8], b[12], b[14], b.len() % 4), (1, 1, 13, 0));
        assert_eq!(&b[16..29], b"Net/ThemeName");
        let n = b[36] as usize;
        (String::from_utf8(b[40..40 + n].to_vec()).unwrap(), b[4])
    };
    assert!(resources().contains("Xft.dpi") && !resources().contains("*background"));
    let dark = Look { dark: true, bg: 0x101010, surface: 0x202020, text: 0xeeeeee, border: 0x404040, accent: 0x6e9bff, ..Default::default() };
    rig.h.set_look(Some(dark.clone()));
    // The owner says that it is there.
    let owner = wait(&c, |e| if let Event::ClientMessage(m) = e { (m.type_ == atom(&c, "MANAGER")).then(|| m.data.as_data32()) } else { None });
    assert_eq!(owner[1], sel);
    assert_eq!(c.get_selection_owner(sel).unwrap().reply().unwrap().owner, owner[2]);
    assert_eq!(name(owner[2]), ("Adwaita-dark".into(), 1));
    assert!(resources().contains("*background:\t#202020\n") && resources().contains("Xft.dpi"));
    assert!(rig.told(|m| if let HostCmd::Look(Some(l)) = m { Some(*l == dark) } else { None }));
    // What a program wrote stays, and the settings change while programs run.
    c.change_window_attributes(owner[2], &ChangeWindowAttributesAux::new().event_mask(EventMask::PROPERTY_CHANGE)).unwrap().check().unwrap();
    c.change_property8(PropMode::REPLACE, r, AtomEnum::RESOURCE_MANAGER, AtomEnum::STRING, b"*mine:\t1\n").unwrap().check().unwrap();
    rig.h.set_look(Some(Look { dark: false, ..dark }));
    assert_eq!(wait(&c, |e| if let Event::PropertyNotify(p) = e { Some(p.atom) } else { None }), prop);
    assert_eq!(name(owner[2]), ("Adwaita".into(), 2));
    assert_eq!(resources(), "*mine:\t1\n");
    rig.h.set_look(None);
    assert_eq!(wait(&c, |e| if let Event::PropertyNotify(p) = e { Some(p.state) } else { None }), Property::DELETE);
    assert_eq!(c.get_selection_owner(sel).unwrap().reply().unwrap().owner, 0);
}

#[test]
fn eyes_follow_the_pointer_beside_every_window() {
    use x11rb::protocol::xinput::{Device, EventMask as Mask, XIEventMask};
    let rig = Rig::new();
    let c = rig.client();
    let asked = |on| rig.told(|m| if let HostCmd::Watch(w) = m { (*w == on).then_some(()) } else { None });
    c.xinput_xi_query_version(2, 2).unwrap().reply().unwrap();
    c.xinput_xi_select_events(root(&c), &[Mask { deviceid: Device::ALL_MASTER.into(), mask: vec![XIEventMask::RAW_MOTION] }]).unwrap().check().unwrap();
    asked(true);
    for at in [(40, 50), (700, 20)] {
        rig.ev(HostEvent::Motion { win: None, x: at.0, y: at.1 });
        wait(&c, |e| matches!(e, Event::XinputRawMotion(_)).then_some(()));
        let p = c.query_pointer(root(&c)).unwrap().reply().unwrap();
        assert_eq!((p.root_x as i32, p.root_y as i32), at);
    }
    // Nobody looks any more once the program is gone.
    drop(c);
    asked(false);
}
