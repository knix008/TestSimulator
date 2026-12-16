//! What the X servers here show, kept for the pages that look at it. Every page (a "viewer") gets the
//! windows as they are and the pixels that changed, as fast as it takes them.
use crate::http::Door;
use crate::{pixels, ws};
use myx_core::host::{Clip, CursorDef, Host, HostCmd, HostEvent, Monitor, Screen, TopInfo};
use myx_core::region::Rect;
use myx_core::surface::SurfRef;
use myx_core::Handle;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::io::{BufReader, Result};
use std::net::TcpStream;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

/// Pictures on the way that the page has not yet shown.
const AHEAD: u32 = 3;
/// More changed places than this are sent as one.
const PLACES: usize = 12;
/// The largest part of a window sent at once, in pixels.
const PART: i32 = 512 * 1024;

/// Windows of the system that show one X window each (Linux and macOS). Called from the server's thread:
/// it must not wait for that thread.
pub trait Shell: Send + Sync {
    fn command(&self, display: u16, c: &HostCmd);
}

struct Shown {
    at: Rect,
    placed: bool,
    popup: bool,
    owner: u32,
    info: TopInfo,
    surface: SurfRef,
    shape: Option<Vec<Rect>>,
    /// Maximized, over the whole screen, above the others.
    state: (bool, bool, bool),
    iconic: bool,
}

struct Display {
    handle: Handle,
    /// From the lowest to the highest.
    wins: Vec<(u32, Shown)>,
    cursor: Value,
    rooted: bool,
    /// A program follows the pointer everywhere.
    watched: bool,
}

#[derive(Default)]
struct Viewer {
    queue: VecDeque<String>,
    dirty: HashMap<(u16, u32), Vec<Rect>>,
    ahead: u32,
    /// Only this window.
    only: Option<(u16, u32)>,
    /// The number of the system's window it is in.
    slot: Option<u32>,
    closed: bool,
}

#[derive(Default)]
struct Inner {
    displays: HashMap<u16, Display>,
    viewers: HashMap<u32, Viewer>,
    next: u32,
    clip: Clip,
    /// Which X window each window of the system shows.
    slots: HashMap<u32, (u16, u32)>,
}

pub struct Stage {
    inner: Mutex<Inner>,
    wake: Condvar,
    shell: Option<Arc<dyn Shell>>,
    screen: Mutex<(Screen, Vec<Monitor>)>,
}

fn rect(r: &Rect) -> Value {
    json!([r.x, r.y, r.w, r.h])
}
fn info(i: &TopInfo) -> Value {
    let icon = i.icon.as_ref().and_then(|(w, h, px)| pixels::png(*w, *h, px)).map(|b| format!("data:image/png;base64,{}", ws::base64(&b)));
    json!({ "title": i.title, "min": i.min, "max": i.max, "inc": i.inc, "base": i.base, "frame": i.frame, "icon": icon })
}
fn shape(s: &Option<Vec<Rect>>) -> Value {
    s.as_ref().map_or(Value::Null, |s| s.iter().map(rect).collect())
}
fn show(d: u16, w: u32, s: &Shown, rooted: bool) -> Value {
    json!({ "t": "show", "d": d, "w": w, "at": rect(&s.at), "placed": s.placed, "popup": s.popup, "owner": s.owner, "info": info(&s.info), "shape": shape(&s.shape),
        "state": s.state, "iconic": s.iconic, "root": rooted })
}
fn cursor(c: &Option<Arc<CursorDef>>) -> Value {
    let Some(c) = c else { return json!({ "name": "default" }) };
    let name = c.standard.map(|s| match s {
        152 => "text",
        58 | 60 => "pointer",
        30 | 34 | 130 => "crosshair",
        52 => "move",
        150 => "wait",
        92 => "help",
        70 | 96 | 108 => "ew-resize",
        16 | 42 | 116 | 138 => "ns-resize",
        14 | 134 => "nwse-resize",
        12 | 136 => "nesw-resize",
        2 | 68 => "default",
        _ => "",
    });
    if let Some(n) = name.filter(|n| !n.is_empty()) {
        return json!({ "name": n });
    }
    if c.argb.iter().all(|p| p >> 24 == 0) {
        return json!({ "name": "none" });
    }
    match pixels::png(c.w, c.h, &c.argb) {
        Some(b) => json!({ "url": format!("data:image/png;base64,{}", ws::base64(&b)), "x": c.hot.0, "y": c.hot.1 }),
        None => json!({ "name": "default" }),
    }
}
fn clip(c: &Clip) -> Value {
    json!({ "t": "clip", "text": c.text, "png": c.png.as_ref().map(|b| ws::base64(b)) })
}

impl Inner {
    fn say(&mut self, v: Value, about: Option<(u16, u32)>) {
        let s = v.to_string();
        for x in self.viewers.values_mut() {
            if x.only.is_none() || about.is_none() || x.only == about {
                x.queue.push_back(s.clone());
            }
        }
    }
    fn win(&mut self, d: u16, w: u32) -> Option<&mut Shown> {
        self.displays.get_mut(&d)?.wins.iter_mut().find(|x| x.0 == w).map(|x| &mut x.1)
    }
    fn touch(&mut self, d: u16, w: u32, r: Rect) {
        for x in self.viewers.values_mut().filter(|x| x.only.is_none_or(|o| o == (d, w))) {
            let v = x.dirty.entry((d, w)).or_default();
            if v.iter().any(|o| o.and(&r) == r) {
                continue;
            }
            v.retain(|o| o.and(&r) != *o);
            v.push(r);
            if v.len() > PLACES {
                let all = v.iter().fold(Rect::default(), |a, b| a.join(b));
                *v = vec![all];
            }
        }
    }
}

/// What a window of the system shows while it has no X window.
const NOTHING: (u16, u32) = (u16::MAX, 0);

/// One X server's way to the pages.
struct WebHost {
    stage: Arc<Stage>,
    d: u16,
    size: Option<Screen>,
}

impl Host for WebHost {
    fn send(&mut self, c: HostCmd) {
        self.stage.command(self.d, &c);
        if let Some(s) = &self.stage.shell {
            s.command(self.d, &c);
        }
    }
    fn screen(&self) -> Screen {
        self.size.unwrap_or(self.stage.screen.lock().unwrap().0)
    }
    fn monitors(&self) -> Vec<Monitor> {
        if self.size.is_some() { vec![] } else { self.stage.screen.lock().unwrap().1.clone() }
    }
}

impl Stage {
    /// Without a shell the pages show the windows themselves.
    pub fn new(shell: Option<Arc<dyn Shell>>, screen: Screen, monitors: Vec<Monitor>) -> Arc<Stage> {
        Arc::new(Stage { inner: Default::default(), wake: Condvar::new(), shell, screen: Mutex::new((screen, monitors)) })
    }
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// The host for an X server; `size` for a whole desktop.
    pub fn host(self: &Arc<Self>, handle: Handle, size: Option<(i32, i32)>) -> Box<dyn Host> {
        let d = handle.port - 6000;
        let dpi = self.screen.lock().unwrap().0.dpi;
        self.lock().displays.insert(d, Display { handle, wins: vec![], cursor: json!({ "name": "default" }), rooted: size.is_some(), watched: false });
        Box::new(WebHost { stage: self.clone(), d, size: size.map(|(w, h)| Screen { w, h, dpi }) })
    }

    pub fn set_screen(&self, s: Screen, m: Vec<Monitor>) {
        *self.screen.lock().unwrap() = (s, m.clone());
        let all: Vec<Handle> = self.lock().displays.values().filter(|d| !d.rooted).map(|d| d.handle.clone()).collect();
        all.iter().for_each(|h| h.host_event(HostEvent::Screen(s, m.clone())));
    }

    /// Gives the system's window `slot` an X window to show, or takes it away.
    pub fn assign(&self, slot: u32, what: Option<(u16, u32)>) {
        let mut guard = self.lock();
        let i = &mut *guard;
        match what {
            Some(w) => drop(i.slots.insert(slot, w)),
            None => drop(i.slots.remove(&slot)),
        }
        for v in i.viewers.values_mut().filter(|v| v.slot == Some(slot)) {
            let o = what.unwrap_or(NOTHING);
            v.only = Some(o);
            v.dirty.clear();
            v.queue.push_back(json!({ "t": "blank" }).to_string());
            if let Some((x, (w, s))) = i.displays.get(&o.0).and_then(|x| x.wins.iter().find(|w| w.0 == o.1).map(|w| (x, w))) {
                v.queue.push_back(show(o.0, *w, s, x.rooted).to_string());
                v.queue.push_back(json!({ "t": "cursor", "d": o.0, "cursor": x.cursor }).to_string());
                v.dirty.insert(o, vec![Rect::new(0, 0, s.at.w, s.at.h)]);
            }
        }
        drop(guard);
        self.wake.notify_all();
    }

    /// The window under a point. A page that holds the pointer speaks for its own window only, but menus
    /// lie over it and the pointer may be somewhere else by now.
    fn under(i: &Inner, d: u16, said: Option<u32>, x: i32, y: i32) -> Option<u32> {
        let Some(s) = i.displays.get(&d).filter(|s| !s.rooted) else { return said };
        let over = |w: &&(u32, Shown)| !w.1.iconic && w.1.at.has(x, y) && w.1.shape.as_ref().is_none_or(|s| s.iter().any(|r| r.has(x - w.1.at.x, y - w.1.at.y)));
        let win = |w: &(u32, Shown)| w.0;
        // Whatever the page says it is over is really there, unless a menu is on top.
        s.wins.iter().rev().filter(|w| w.1.popup).find(over).map(win).or_else(|| {
            let said = said?;
            s.wins.iter().find(|w| w.0 == said).filter(over).or_else(|| s.wins.iter().rev().find(over)).map(win)
        })
    }

    /// Passes on what the user did with a window.
    pub fn tell(&self, d: u16, mut e: HostEvent) {
        let h = {
            let mut i = self.lock();
            if let HostEvent::Motion { win, x, y } | HostEvent::Button { win, x, y, .. } = &mut e {
                *win = Self::under(&i, d, *win, *x, *y);
            }
            match &e {
                HostEvent::Moved { win, x, y } => {
                    let v = json!({ "t": "moved", "d": d, "w": win, "x": x, "y": y });
                    if let Some(w) = i.win(d, *win) {
                        (w.at.x, w.at.y, w.placed) = (*x, *y, true);
                        i.say(v, Some((d, *win)));
                    }
                }
                HostEvent::Resized { win, w: wide, h: high } => {
                    if let Some(w) = i.win(d, *win) {
                        (w.at.w, w.at.h) = (*wide, *high);
                        let v = json!({ "t": "place", "d": d, "w": win, "at": rect(&w.at) });
                        i.say(v, Some((d, *win)));
                        i.touch(d, *win, Rect::new(0, 0, *wide, *high));
                    }
                }
                HostEvent::Iconic { win, on } => {
                    if let Some(w) = i.win(d, *win) {
                        w.iconic = *on;
                    }
                }
                _ => {}
            }
            let Some(x) = i.displays.get(&d) else { return };
            x.handle.clone()
        };
        self.wake.notify_all();
        h.host_event(e);
    }

    /// An event of the program for the management page.
    pub fn event(&self, v: &Value) {
        let mut i = self.lock();
        let s = json!({ "t": "event", "event": v }).to_string();
        i.viewers.values_mut().filter(|x| x.only.is_none()).for_each(|x| x.queue.push_back(s.clone()));
        drop(i);
        self.wake.notify_all();
    }

    pub fn viewers(&self) -> usize {
        self.lock().viewers.len()
    }
    pub fn close_viewers(&self) {
        self.lock().viewers.values_mut().for_each(|v| v.closed = true);
        self.wake.notify_all();
    }

    fn command(&self, d: u16, c: &HostCmd) {
        let mut i = self.lock();
        let mut words = None;
        match c {
            HostCmd::Show { win, at, placed, popup, owner, info, surface, shape } => {
                let rooted = i.displays.get(&d).is_some_and(|x| x.rooted);
                let s = Shown { at: *at, placed: *placed, popup: *popup, owner: *owner, info: info.clone(), surface: surface.clone(), shape: shape.clone(), state: Default::default(), iconic: false };
                let v = show(d, *win, &s, rooted);
                if let Some(x) = i.displays.get_mut(&d) {
                    x.wins.push((*win, s));
                }
                let all = Rect::new(0, 0, at.w, at.h);
                i.say(v, Some((d, *win)));
                i.touch(d, *win, all);
            }
            HostCmd::Hide(w) => {
                if let Some(x) = i.displays.get_mut(&d) {
                    x.wins.retain(|x| x.0 != *w);
                }
                i.viewers.values_mut().for_each(|v| drop(v.dirty.remove(&(d, *w))));
                words = Some((json!({ "t": "hide", "d": d, "w": w }), *w));
            }
            HostCmd::Configure { win, at } => {
                if let Some(s) = i.win(d, *win) {
                    let grown = (s.at.w, s.at.h) != (at.w, at.h);
                    s.at = *at;
                    i.say(json!({ "t": "place", "d": d, "w": win, "at": rect(at) }), Some((d, *win)));
                    if grown {
                        i.touch(d, *win, Rect::new(0, 0, at.w, at.h));
                    }
                }
            }
            HostCmd::Raise(w) | HostCmd::Lower(w) => {
                let up = matches!(c, HostCmd::Raise(_));
                if let Some(x) = i.displays.get_mut(&d) {
                    if let Some(at) = x.wins.iter().position(|x| x.0 == *w) {
                        let one = x.wins.remove(at);
                        let n = if up { x.wins.len() } else { 0 };
                        x.wins.insert(n, one);
                    }
                }
                words = Some((json!({ "t": if up { "raise" } else { "lower" }, "d": d, "w": w }), *w));
            }
            HostCmd::Info(w, n) => {
                if let Some(s) = i.win(d, *w) {
                    s.info = n.clone();
                }
                words = Some((json!({ "t": "info", "d": d, "w": w, "info": info(n) }), *w));
            }
            HostCmd::Shape(w, n) => {
                if let Some(s) = i.win(d, *w) {
                    s.shape = n.clone();
                }
                words = Some((json!({ "t": "shape", "d": d, "w": w, "shape": shape(n) }), *w));
            }
            HostCmd::Damage(w, r) => i.touch(d, *w, *r),
            HostCmd::Cursor(n) => {
                let v = cursor(n);
                i.say(json!({ "t": "cursor", "d": d, "cursor": v }), None);
                if let Some(x) = i.displays.get_mut(&d) {
                    x.cursor = v;
                }
            }
            HostCmd::Watch(on) => {
                if let Some(x) = i.displays.get_mut(&d) {
                    x.watched = *on;
                }
                i.say(json!({ "t": "watch", "d": d, "on": on }), None);
            }
            HostCmd::Focus(w) => words = Some((json!({ "t": "focus", "d": d, "w": w }), *w)),
            HostCmd::Iconify(w) => {
                if let Some(s) = i.win(d, *w) {
                    s.iconic = true;
                }
                words = Some((json!({ "t": "iconify", "d": d, "w": w }), *w));
            }
            HostCmd::Drag { win, edge } => words = Some((json!({ "t": "drag", "d": d, "w": win, "edge": edge }), *win)),
            HostCmd::State { win, maximized, full, above } => {
                if let Some(s) = i.win(d, *win) {
                    s.state = (*maximized, *full, *above);
                }
                words = Some((json!({ "t": "state", "d": d, "w": win, "state": [maximized, full, above] }), *win));
            }
            HostCmd::Clipboard(c) => {
                i.clip = c.clone();
                i.say(clip(c), None);
            }
            HostCmd::Bell(_) => i.say(json!({ "t": "bell" }), None),
            // The page has the theme itself.
            HostCmd::Look(_) | HostCmd::Warp(..) | HostCmd::Grab(_) => {}
            HostCmd::Quit => {
                let gone: Vec<u32> = i.displays.remove(&d).map(|x| x.wins.iter().map(|w| w.0).collect()).unwrap_or_default();
                for w in gone {
                    i.viewers.values_mut().for_each(|v| drop(v.dirty.remove(&(d, w))));
                    i.say(json!({ "t": "hide", "d": d, "w": w }), Some((d, w)));
                }
            }
        }
        if let Some((v, w)) = words {
            i.say(v, Some((d, w)));
        }
        drop(i);
        self.wake.notify_all();
    }

    /// One page: this thread hears it, another speaks. Returns when it is gone.
    pub(crate) fn view(self: Arc<Self>, mut from: BufReader<TcpStream>, to: TcpStream, slot: Option<u32>, near: bool, door: &Arc<dyn Door>) -> Result<()> {
        let id = {
            let mut i = self.lock();
            i.next += 1;
            let id = i.next;
            let only = slot.map(|s| i.slots.get(&s).copied().unwrap_or(NOTHING));
            let mut v = Viewer { only, slot, ..Default::default() };
            v.queue.push_back(json!({ "t": "hello", "windows": self.shell.is_none() }).to_string());
            for (d, x) in &i.displays {
                for (w, s) in &x.wins {
                    if only.is_none_or(|o| o == (*d, *w)) {
                        v.queue.push_back(show(*d, *w, s, x.rooted).to_string());
                        v.dirty.insert((*d, *w), vec![Rect::new(0, 0, s.at.w, s.at.h)]);
                    }
                }
                v.queue.push_back(json!({ "t": "cursor", "d": d, "cursor": x.cursor }).to_string());
                if x.watched {
                    v.queue.push_back(json!({ "t": "watch", "d": d, "on": true }).to_string());
                }
            }
            i.viewers.insert(id, v);
            id
        };
        let sock = to.try_clone()?;
        let me = self.clone();
        let speaker = std::thread::spawn(move || {
            let _ = me.speak(id, to, near);
            let _ = sock.shutdown(std::net::Shutdown::Both);
        });
        let mut whole = vec![];
        loop {
            match ws::read(&mut from, &mut whole) {
                Ok(ws::Message::Text(t)) => {
                    if let Ok(v) = serde_json::from_str::<Value>(&t) {
                        self.heard(id, &v, slot.is_none(), door);
                    }
                }
                Ok(ws::Message::Close) | Err(_) => break,
            }
        }
        if let Some(v) = self.lock().viewers.get_mut(&id) {
            v.closed = true;
        }
        self.wake.notify_all();
        let _ = speaker.join();
        self.lock().viewers.remove(&id);
        Ok(())
    }

    fn speak(&self, id: u32, mut to: TcpStream, near: bool) -> Result<()> {
        loop {
            let mut i = self.lock();
            let (words, pictures) = loop {
                let Some(v) = i.viewers.get_mut(&id) else { return Ok(()) };
                if v.closed {
                    drop(i);
                    return ws::close(&mut to);
                }
                let words: Vec<String> = v.queue.drain(..).collect();
                let pictures = if v.ahead < AHEAD { std::mem::take(&mut v.dirty) } else { HashMap::new() };
                if !words.is_empty() || !pictures.is_empty() {
                    break (words, pictures);
                }
                let waited = self.wake.wait_timeout(i, Duration::from_secs(20)).unwrap_or_else(|p| p.into_inner());
                i = waited.0;
                // Nothing to say for a while: keeps ways through other computers open.
                if waited.1.timed_out() {
                    break (vec!["{\"t\":\"still\"}".to_string()], HashMap::new());
                }
            };
            let mut all = vec![];
            for ((d, w), places) in pictures {
                let Some(s) = i.win(d, w) else { continue };
                all.push((d, w, s.surface.clone(), places));
            }
            drop(i);
            for s in words {
                ws::text(&mut to, &s)?;
            }
            for (d, w, surface, places) in all {
                for p in places {
                    let mut y = p.y;
                    while y < p.b() {
                        // Large parts go in slices, so that nothing waits long for the window's pixels.
                        let h = (PART / p.w.max(1)).clamp(1, p.b() - y);
                        let (px, r, opaque) = {
                            let s = surface.lock().unwrap();
                            let r = Rect::new(p.x, y, p.w, h).and(&s.bounds());
                            (s.read(&r), r, s.depth < 32)
                        };
                        y += h;
                        if r.empty() {
                            continue;
                        }
                        let last = y >= p.b();
                        let way = if near { pixels::PLAIN } else { pixels::PACKED };
                        let mut b = Vec::with_capacity(32 + px.len() * if near { 4 } else { 1 });
                        for n in [way | (last as u32) << 8, d as u32, w, r.x as u32, r.y as u32, r.w as u32, r.h as u32, 0] {
                            b.extend(n.to_le_bytes());
                        }
                        if near { pixels::plain(&px, opaque, &mut b) } else { pixels::packed(&px, opaque, &mut b) }
                        if last {
                            if let Some(v) = self.lock().viewers.get_mut(&id) {
                                v.ahead += 1;
                            }
                        }
                        ws::binary(&mut to, &b)?;
                    }
                }
            }
        }
    }

    fn reply(&self, id: u32, v: Value) {
        if let Some(x) = self.lock().viewers.get_mut(&id) {
            x.queue.push_back(v.to_string());
        }
        self.wake.notify_all();
    }

    /// What a page says: a command of the management page, or input for a window.
    fn heard(self: &Arc<Self>, id: u32, v: &Value, whole: bool, door: &Arc<dyn Door>) {
        let n = |k: &str| v[k].as_f64().unwrap_or(0.0).clamp(-1e6, 1e6).round() as i32;
        let (d, on) = (n("d") as u16, v["on"].as_bool().unwrap_or(false));
        let win = v["w"].as_u64().unwrap_or(0) as u32;
        let over = (win != 0).then_some(win);
        let size = |k: &str| n(k).clamp(1, 16384);
        let e = match v["t"].as_str().unwrap_or("") {
            "ok" => {
                if let Some(x) = self.lock().viewers.get_mut(&id) {
                    x.ahead = x.ahead.saturating_sub(1);
                }
                return self.wake.notify_all();
            }
            "call" if whole => {
                let (me, door) = (self.clone(), door.clone());
                let (number, command, args) = (v["id"].clone(), v["command"].as_str().unwrap_or("").to_string(), v["args"].clone());
                // Some commands take long (connecting): the page goes on.
                std::thread::spawn(move || {
                    let r = door.call(&command, args);
                    me.reply(id, match r {
                        Ok(v) => json!({ "t": "done", "id": number, "ok": v }),
                        Err(e) => json!({ "t": "done", "id": number, "error": e }),
                    });
                });
                return;
            }
            "screen" if self.shell.is_none() => {
                let s = Screen { w: size("wide"), h: size("high"), dpi: n("dpi").clamp(72, 480) };
                if self.screen.lock().unwrap().0 != s {
                    let all = Rect::new(0, 0, s.w, s.h);
                    self.set_screen(s, vec![Monitor { name: "page".into(), at: all, work: all, primary: true }]);
                }
                return;
            }
            "copied" => {
                let c = Clip { text: v["text"].as_str().map(Into::into), png: v["png"].as_str().and_then(ws::unbase64) };
                let all: Vec<Handle> = self.lock().displays.values().map(|d| d.handle.clone()).collect();
                return all.iter().for_each(|h| h.host_event(HostEvent::Clipboard(c.clone())));
            }
            "motion" => HostEvent::Motion { win: over, x: n("x"), y: n("y") },
            "button" => HostEvent::Button { win: over, n: n("n").clamp(1, 9) as u8, down: on, x: n("x"), y: n("y") },
            "key" => HostEvent::Key { code: n("code").clamp(8, 255) as u8, down: on },
            "text" => HostEvent::Text(v["text"].as_str().unwrap_or("").chars().take(10_000).collect()),
            "locks" => HostEvent::Locks { caps: v["caps"].as_bool().unwrap_or(false), num: v["num"].as_bool().unwrap_or(true) },
            "focus" => HostEvent::Focus(over),
            "close" => HostEvent::Close(win),
            "moved" => HostEvent::Moved { win, x: n("x"), y: n("y") },
            "resized" => HostEvent::Resized { win, w: size("wide"), h: size("high") },
            "iconic" => HostEvent::Iconic { win, on },
            "maximized" => HostEvent::Maximized { win, on },
            _ => return,
        };
        self.tell(d, e);
    }
}
