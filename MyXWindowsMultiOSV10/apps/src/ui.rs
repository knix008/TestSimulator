//! The window of a small program: connection, keyboard, pointer, clipboard, and a picture sent when it changes.
use crate::draw::Pix;
use crate::{theme, Failed, Server};
use std::sync::Arc;
use std::time::Duration;
use x11rb::connection::{Connection, RequestConnection};
use x11rb::protocol::xproto::*;
use x11rb::protocol::Event;
use x11rb::rust_connection::{DefaultStream, RustConnection};
use x11rb::wrapper::ConnectionExt as _;
use x11rb::{COPY_DEPTH_FROM_PARENT, CURRENT_TIME, NONE};

x11rb::atom_manager! {
    pub Atoms: AtomsCookie {
        WM_PROTOCOLS, WM_DELETE_WINDOW, _NET_WM_NAME, _NET_WM_ICON, UTF8_STRING, CLIPBOARD, TARGETS, TEXT,
        INCR, MYX_WAKE, MYX_TICK, MYX_PASTE, MYX_THEME,
    }
}

/// How the window starts.
pub struct Look {
    pub title: String,
    /// WM_CLASS: the name the server's list shows.
    pub class: &'static str,
    pub size: (u16, u16),
    pub min: (u16, u16),
    /// Size steps and the size of no steps (a terminal's letters).
    pub step: Option<((u16, u16), (u16, u16))>,
    pub tick: Option<Duration>,
}

#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct Mods {
    pub shift: bool,
    pub ctrl: bool,
    pub alt: bool,
}

#[derive(Debug)]
pub enum In {
    Resize,
    Key { sym: u32, ch: Option<char>, mods: Mods },
    Button { n: u8, x: i16, y: i16, down: bool, mods: Mods },
    Move { x: i16, y: i16, held: bool },
    /// The pointer anywhere on the screen, measured from this window (`Ui::where_is`).
    Focus(bool),
    Paste(String),
    Tick,
    Wake,
}

/// What a program wants after something happened.
#[derive(Default)]
pub struct Out {
    /// Rows that changed (`y`, height); `all` for the whole picture.
    pub rows: Vec<(u32, u32)>,
    pub all: bool,
    pub title: Option<String>,
    pub quit: bool,
    /// Text given to the others: (primary, clipboard).
    pub copy: Option<(String, bool)>,
    /// Asks for the others' text: true is the clipboard, false the selected text.
    pub paste: Option<bool>,
}

/// What the server told about itself at the start.
pub struct Facts {
    pub display: u16,
    pub vendor: String,
    pub release: u32,
    pub protocol: String,
    pub size: (u16, u16),
    pub depth: u8,
    pub longest: usize,
    pub extensions: Vec<String>,
}

pub trait App: Send {
    fn look(&self) -> Look;
    fn facts(&mut self, _: &Facts) {}
    /// It wants to know where the pointer is also outside of its window.
    fn watches(&self) -> bool {
        false
    }
    fn on(&mut self, e: In, pix: &mut Pix, pointer: &dyn Fn() -> (i16, i16)) -> Out;
    /// A small picture for the title bar and the task bar.
    fn icon(&self, pix: &mut Pix);
}

pub struct Ui {
    conn: Arc<RustConnection>,
    win: Window,
    gc: Gcontext,
    a: Atoms,
    tick: Option<Duration>,
    display: u16,
}

pub struct Waker(Arc<RustConnection>, Window, Atom);
impl Waker {
    pub(crate) fn same(&self, o: &Waker) -> bool {
        Arc::ptr_eq(&self.0, &o.0) && self.1 == o.1
    }
    /// False once the window is gone.
    pub fn wake(&self) -> bool {
        let e = ClientMessageEvent::new(32, self.1, self.2, [0u32; 5]);
        self.0.send_event(false, self.1, EventMask::NO_EVENT, e).is_ok() && self.0.flush().is_ok()
    }
}

/// Takes the window from the list of those that follow the theme when it ends, however it ends.
struct Forget(Waker);
impl Drop for Forget {
    fn drop(&mut self) {
        theme::forget(&self.0);
    }
}

struct Keys {
    first: u8,
    per: usize,
    syms: Vec<u32>,
}

impl Keys {
    fn read(c: &RustConnection) -> Result<Keys, Failed> {
        let (a, b) = (c.setup().min_keycode, c.setup().max_keycode);
        let m = c.get_keyboard_mapping(a, b - a + 1)?.reply()?;
        Ok(Keys { first: a, per: m.keysyms_per_keycode as usize, syms: m.keysyms })
    }
    fn sym(&self, code: u8, state: KeyButMask) -> u32 {
        let at = (code.saturating_sub(self.first)) as usize * self.per;
        let get = |i: usize| if i < self.per { self.syms.get(at + i).copied().unwrap_or(0) } else { 0 };
        let shift = state.contains(KeyButMask::SHIFT);
        let (plain, shifted) = (get(0), if get(1) != 0 { get(1) } else { get(0) });
        // Num Lock (Mod2) turns the keypad to digits.
        if (0xff80..=0xffbd).contains(&shifted) && state.contains(KeyButMask::MOD2) {
            return if shift { plain } else { shifted };
        }
        let caps = state.contains(KeyButMask::LOCK) && char_of(plain).is_some_and(char::is_alphabetic);
        if shift != caps { shifted } else { plain }
    }
}

/// The letter a key symbol stands for.
pub fn char_of(sym: u32) -> Option<char> {
    match sym {
        0x20..=0x7e | 0xa0..=0xff => char::from_u32(sym),
        0x0100_0000..=0x0110_ffff => char::from_u32(sym - 0x0100_0000),
        0x20ac => Some('€'),
        0xff80 => Some(' '),
        0xffaa..=0xffb9 => char::from_u32(sym - 0xff80),
        _ => None,
    }
}

fn mods(s: KeyButMask) -> Mods {
    Mods { shift: s.contains(KeyButMask::SHIFT), ctrl: s.contains(KeyButMask::CONTROL), alt: s.contains(KeyButMask::MOD1) }
}

impl Ui {
    pub fn open(server: &Server, look: &Look) -> Result<Ui, Failed> {
        let sock = std::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, 6000 + server.display))?;
        let (stream, _) = DefaultStream::from_tcp_stream(sock)?;
        let (name, data) = match &server.cookie {
            Some(c) => (b"MIT-MAGIC-COOKIE-1".to_vec(), c.clone()),
            None => Default::default(),
        };
        let conn = Arc::new(RustConnection::connect_to_stream_with_auth_info(stream, 0, name, data)?);
        let a = Atoms::new(&conn)?.reply()?;
        let screen = &conn.setup().roots[0];
        let (win, gc) = (conn.generate_id()?, conn.generate_id()?);
        let events = EventMask::EXPOSURE
            | EventMask::STRUCTURE_NOTIFY
            | EventMask::KEY_PRESS
            | EventMask::BUTTON_PRESS
            | EventMask::BUTTON_RELEASE
            | EventMask::POINTER_MOTION
            | EventMask::FOCUS_CHANGE;
        let aux = CreateWindowAux::new().event_mask(events).background_pixmap(NONE).bit_gravity(Gravity::NORTH_WEST);
        conn.create_window(COPY_DEPTH_FROM_PARENT, win, screen.root, 0, 0, look.size.0, look.size.1, 0, WindowClass::INPUT_OUTPUT, 0, &aux)?;
        conn.create_gc(gc, win, &CreateGCAux::new().graphics_exposures(0))?;
        let class = format!("{0}\0{0}\0", look.class);
        conn.change_property8(PropMode::REPLACE, win, AtomEnum::WM_CLASS, AtomEnum::STRING, class.as_bytes())?;
        conn.change_property32(PropMode::REPLACE, win, a.WM_PROTOCOLS, AtomEnum::ATOM, &[a.WM_DELETE_WINDOW])?;
        // WM_NORMAL_HINTS: smallest size, size steps and the size they count from.
        let mut hints = [0u32; 18];
        hints[0] = 1 << 4;
        (hints[5], hints[6]) = (look.min.0 as u32, look.min.1 as u32);
        if let Some((step, base)) = look.step {
            hints[0] |= 1 << 6 | 1 << 8;
            (hints[9], hints[10], hints[15], hints[16]) = (step.0 as u32, step.1 as u32, base.0 as u32, base.1 as u32);
        }
        conn.change_property32(PropMode::REPLACE, win, AtomEnum::WM_NORMAL_HINTS, AtomEnum::WM_SIZE_HINTS, &hints)?;
        let ui = Ui { conn, win, gc, a, tick: look.tick, display: server.display };
        ui.title(&look.title)?;
        Ok(ui)
    }

    pub fn waker(&self) -> Waker {
        Waker(self.conn.clone(), self.win, self.a.MYX_WAKE)
    }

    fn facts(&self) -> Result<Facts, Failed> {
        let s = self.conn.setup();
        let r = &s.roots[0];
        let mut extensions: Vec<String> = self.conn.list_extensions()?.reply()?.names.iter().map(|n| String::from_utf8_lossy(&n.name).into()).collect();
        extensions.sort();
        Ok(Facts {
            display: self.display,
            vendor: String::from_utf8_lossy(&s.vendor).into(),
            release: s.release_number,
            protocol: format!("X{}.{}", s.protocol_major_version, s.protocol_minor_version),
            size: (r.width_in_pixels, r.height_in_pixels),
            depth: r.root_depth,
            longest: self.conn.maximum_request_bytes(),
            extensions,
        })
    }

    fn title(&self, t: &str) -> Result<(), Failed> {
        self.conn.change_property8(PropMode::REPLACE, self.win, self.a._NET_WM_NAME, self.a.UTF8_STRING, t.as_bytes())?;
        self.conn.change_property8(PropMode::REPLACE, self.win, AtomEnum::WM_NAME, self.a.UTF8_STRING, t.as_bytes())?;
        Ok(())
    }

    fn icon(&self, app: &dyn App) -> Result<(), Failed> {
        let mut data = Vec::new();
        for n in [16u32, 32, 48] {
            let mut p = Pix::new(n, n);
            app.icon(&mut p);
            data.extend([n, n]);
            data.extend(p.map.pixels().iter().map(|c| {
                let c = c.demultiply();
                u32::from_be_bytes([c.alpha(), c.red(), c.green(), c.blue()])
            }));
        }
        self.conn.change_property32(PropMode::REPLACE, self.win, self.a._NET_WM_ICON, AtomEnum::CARDINAL, &data)?;
        Ok(())
    }

    fn show(&self, pix: &Pix, y: u32, h: u32) -> Result<(), Failed> {
        let w = pix.map.width();
        let h = h.min(pix.map.height().saturating_sub(y));
        let most = ((self.conn.maximum_request_bytes() - 64) / (w as usize * 4)).clamp(1, 4096) as u32;
        let mut at = y;
        while at < y + h {
            let n = most.min(y + h - at);
            self.conn.put_image(ImageFormat::Z_PIXMAP, self.win, self.gc, w as u16, n as u16, 0, at as i16, 0, 24, &pix.bgrx(at, n))?;
            at += n;
        }
        Ok(())
    }

    /// Runs until the window is closed.
    pub fn run(self, app: &mut dyn App) -> Result<(), Failed> {
        let (c, a) = (&*self.conn, self.a);
        let mut keys = Keys::read(c)?;
        let geo = c.get_geometry(self.win)?.reply()?;
        let mut pix = Pix::new(geo.width as u32, geo.height as u32);
        let pointer = || {
            let r = self.conn.query_pointer(self.win).ok().and_then(|c| c.reply().ok());
            r.map_or((0, 0), |r| (r.win_x, r.win_y))
        };
        // Before the colours are asked for: a change in between is heard then, not missed.
        theme::follow(self.display, Waker(self.conn.clone(), self.win, a.MYX_THEME));
        let _last = Forget(Waker(self.conn.clone(), self.win, a.MYX_THEME));
        pix.t = theme::theme(self.display);
        app.facts(&self.facts()?);
        self.icon(app)?;
        app.on(In::Resize, &mut pix, &pointer);
        if app.watches() {
            use x11rb::protocol::xinput::{self, ConnectionExt as _, XIEventMask};
            // The server looks for the pointer everywhere as long as somebody wants its raw moves.
            c.xinput_xi_query_version(2, 2)?.reply()?;
            let mask = xinput::EventMask { deviceid: u16::from(xinput::Device::ALL_MASTER), mask: vec![XIEventMask::RAW_MOTION] };
            c.xinput_xi_select_events(c.setup().roots[0].root, &[mask])?;
        }
        c.map_window(self.win)?;
        c.flush()?;
        if let Some(every) = self.tick {
            let w = Waker(self.conn.clone(), self.win, a.MYX_TICK);
            crate::spawn("x-tick", move || {
                while w.wake() {
                    std::thread::sleep(every);
                }
                Ok(())
            })?;
        }
        let (mut primary, mut clip) = (String::new(), String::new());
        let mut incoming: Option<Vec<u8>> = None;
        let mut asked_tick = false;
        loop {
            let e = c.wait_for_event()?;
            let mut size = None;
            let heard = match e {
                Event::Expose(e) => {
                    self.show(&pix, e.y as u32, e.height as u32)?;
                    None
                }
                Event::ConfigureNotify(e) => {
                    size = Some((e.width, e.height));
                    None
                }
                Event::KeyPress(e) => {
                    let sym = keys.sym(e.detail, e.state);
                    Some(In::Key { sym, ch: char_of(sym), mods: mods(e.state) })
                }
                Event::ButtonPress(e) => Some(In::Button { n: e.detail, x: e.event_x, y: e.event_y, down: true, mods: mods(e.state) }),
                Event::ButtonRelease(e) => Some(In::Button { n: e.detail, x: e.event_x, y: e.event_y, down: false, mods: mods(e.state) }),
                Event::MotionNotify(e) => Some(In::Move { x: e.event_x, y: e.event_y, held: e.state.contains(KeyButMask::BUTTON1) }),
                Event::FocusIn(_) => Some(In::Focus(true)),
                Event::FocusOut(_) => Some(In::Focus(false)),
                Event::MappingNotify(_) => {
                    keys = Keys::read(c)?;
                    None
                }
                Event::ClientMessage(e) if e.type_ == a.MYX_WAKE => Some(In::Wake),
                Event::ClientMessage(e) if e.type_ == a.MYX_THEME => {
                    pix.t = theme::theme(self.display);
                    app.on(In::Resize, &mut pix, &pointer);
                    self.show(&pix, 0, pix.map.height())?;
                    None
                }
                Event::ClientMessage(e) if e.type_ == a.MYX_TICK => {
                    asked_tick = true;
                    Some(In::Tick)
                }
                Event::ClientMessage(e) if e.type_ == a.WM_PROTOCOLS && e.data.as_data32()[0] == a.WM_DELETE_WINDOW => break,
                Event::DestroyNotify(_) => break,
                Event::SelectionRequest(e) => {
                    self.give(&e, if e.selection == a.CLIPBOARD { &clip } else { &primary })?;
                    None
                }
                Event::SelectionNotify(e) if e.property != NONE => {
                    let p = c.get_property(true, self.win, a.MYX_PASTE, AtomEnum::ANY, 0, u32::MAX / 4)?.reply()?;
                    if p.type_ == a.INCR {
                        incoming = Some(Vec::new());
                        c.change_window_attributes(self.win, &ChangeWindowAttributesAux::new().event_mask(self.events()? | EventMask::PROPERTY_CHANGE))?;
                        c.flush()?;
                        None
                    } else {
                        Some(In::Paste(String::from_utf8_lossy(&p.value).into_owned()))
                    }
                }
                Event::PropertyNotify(e) if e.atom == a.MYX_PASTE && e.state == Property::NEW_VALUE && incoming.is_some() => {
                    let p = c.get_property(true, self.win, a.MYX_PASTE, AtomEnum::ANY, 0, u32::MAX / 4)?.reply()?;
                    if p.value.is_empty() {
                        incoming.take().map(|v| In::Paste(String::from_utf8_lossy(&v).into_owned()))
                    } else {
                        incoming.as_mut().unwrap().extend(p.value);
                        c.flush()?;
                        None
                    }
                }
                _ => None,
            };
            let out = if let Some((w, h)) = size {
                if (w as u32, h as u32) == (pix.map.width(), pix.map.height()) {
                    continue;
                }
                pix.resize(w as u32, h as u32);
                app.on(In::Resize, &mut pix, &pointer);
                Out { all: true, ..Default::default() }
            } else if let Some(h) = heard {
                app.on(h, &mut pix, &pointer)
            } else {
                c.flush()?;
                continue;
            };
            if out.quit {
                break;
            }
            if let Some(t) = &out.title {
                self.title(t)?;
            }
            if let Some((text, clipboard)) = out.copy {
                let sel = if clipboard { a.CLIPBOARD } else { AtomEnum::PRIMARY.into() };
                *(if clipboard { &mut clip } else { &mut primary }) = text;
                c.set_selection_owner(self.win, sel, CURRENT_TIME)?;
            }
            if let Some(clipboard) = out.paste {
                let sel = if clipboard { a.CLIPBOARD } else { AtomEnum::PRIMARY.into() };
                c.convert_selection(self.win, sel, a.UTF8_STRING, a.MYX_PASTE, CURRENT_TIME)?;
            }
            if out.all {
                self.show(&pix, 0, pix.map.height())?;
            } else {
                for (y, h) in out.rows {
                    self.show(&pix, y, h)?;
                }
            }
            if asked_tick && out.all {
                // Waits for the server, so that ticks never pile up on a slow one.
                asked_tick = false;
                c.sync()?;
            }
            c.flush()?;
        }
        c.destroy_window(self.win)?;
        c.flush()?;
        Ok(())
    }

    fn events(&self) -> Result<EventMask, Failed> {
        Ok(self.conn.get_window_attributes(self.win)?.reply()?.your_event_mask)
    }

    /// Answers another program that wants our text.
    fn give(&self, e: &SelectionRequestEvent, text: &str) -> Result<(), Failed> {
        let (c, a) = (&*self.conn, self.a);
        let property = if e.property == NONE { e.target } else { e.property };
        let done = if e.target == a.TARGETS {
            c.change_property32(PropMode::REPLACE, e.requestor, property, AtomEnum::ATOM, &[a.TARGETS, a.UTF8_STRING, a.TEXT, AtomEnum::STRING.into()])?;
            true
        } else if e.target == a.UTF8_STRING || e.target == a.TEXT {
            c.change_property8(PropMode::REPLACE, e.requestor, property, a.UTF8_STRING, text.as_bytes())?;
            true
        } else if e.target == u32::from(AtomEnum::STRING) {
            let latin: Vec<u8> = text.chars().map(|c| if (c as u32) < 256 { c as u8 } else { b'?' }).collect();
            c.change_property8(PropMode::REPLACE, e.requestor, property, AtomEnum::STRING, &latin)?;
            true
        } else {
            false
        };
        let n = SelectionNotifyEvent {
            response_type: SELECTION_NOTIFY_EVENT,
            sequence: 0,
            time: e.time,
            requestor: e.requestor,
            selection: e.selection,
            target: e.target,
            property: if done { property } else { NONE },
        };
        c.send_event(false, e.requestor, EventMask::NO_EVENT, n)?;
        Ok(())
    }
}
