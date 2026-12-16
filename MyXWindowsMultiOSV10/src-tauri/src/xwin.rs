//! X windows as windows of a system for which myx-native has none of its own (Linux, macOS): each is a
//! window with a web view that shows the page xwindow.html; the system draws the frame. Menus take their
//! window from a small stock, since making one takes a moment.
//!
//! `MYX_WEBVIEW_WINDOWS=1` uses this on Windows too, for the tests.
use crate::access::Files;
use crate::engine::lock;
use crate::system;
use myx_core::host::{HostCmd, HostEvent, Look, Monitor, Screen, TopInfo};
use myx_core::region::Rect;
use myx_web::{Door, Lock, Shell, Stage, Web};
use std::collections::HashMap;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

/// Windows kept ready for menus, and the most that are kept.
const READY: usize = 2;
const MOST: usize = 5;
/// After a change made here the system reports steps on the way: they are not the user's.
const SETTLE: Duration = Duration::from_millis(350);

pub fn wanted() -> bool {
    !cfg!(windows) || std::env::var_os("MYX_WEBVIEW_WINDOWS").is_some()
}

/// What an X server wants, in the order of asking.
enum Do {
    Show { win: u32, at: Rect, placed: bool, popup: bool, info: TopInfo },
    Hide(u32),
    Place(u32, Rect),
    Info(u32, TopInfo),
    Focus(u32),
    Iconify(u32),
    Drag(u32, u8),
    State { win: u32, maximized: bool, full: bool, above: bool },
    Grab(bool),
    Watch(bool),
    Warp(i32, i32),
    Copied(myx_core::host::Clip),
    /// The colours of the theme.
    Theme(Option<Look>),
    /// A look at a window when the system has come to rest.
    Look(u32),
    Quit,
}

struct Post(Mutex<Sender<(u16, Do)>>);
impl Shell for Post {
    fn command(&self, display: u16, c: &HostCmd) {
        let what = match c {
            HostCmd::Show { win, at, placed, popup, info, .. } => Do::Show { win: *win, at: *at, placed: *placed, popup: *popup, info: info.clone() },
            HostCmd::Hide(w) => Do::Hide(*w),
            HostCmd::Configure { win, at } => Do::Place(*win, *at),
            HostCmd::Info(w, i) => Do::Info(*w, i.clone()),
            HostCmd::Focus(w) => Do::Focus(*w),
            HostCmd::Iconify(w) => Do::Iconify(*w),
            HostCmd::Drag { win, edge } => Do::Drag(*win, *edge),
            HostCmd::State { win, maximized, full, above } => Do::State { win: *win, maximized: *maximized, full: *full, above: *above },
            HostCmd::Grab(on) => Do::Grab(*on),
            HostCmd::Watch(on) => Do::Watch(*on),
            HostCmd::Warp(x, y) => Do::Warp(*x, *y),
            HostCmd::Clipboard(c) => Do::Copied(c.clone()),
            HostCmd::Look(l) => Do::Theme(l.clone()),
            HostCmd::Quit => Do::Quit,
            _ => return,
        };
        let _ = lock(&self.0).send((display, what));
    }
}

/// The pages of the windows may read their own files and nothing else.
struct Only(Files);
impl Door for Only {
    fn call(&self, _: &str, _: serde_json::Value) -> Result<serde_json::Value, String> {
        Err("notHere".into())
    }
    fn asset(&self, path: &str) -> Option<Vec<u8>> {
        (path == "xwindow.html" || path == "buildinfo.js" || path.starts_with("src/")).then(|| (self.0)(path))?
    }
}

/// The system draws its frames in one of two ways. It may mean the whole program, so a theme that follows
/// the system must leave this open: the page would not hear of the system's change otherwise.
fn tone(l: &Look) -> Option<tauri::Theme> {
    (!l.system).then_some(if l.dark { tauri::Theme::Dark } else { tauri::Theme::Light })
}

struct One {
    window: WebviewWindow,
    slot: u32,
    popup: bool,
    /// The content in X coordinates, as both sides last knew it.
    at: Rect,
    info: TopInfo,
    maximized: bool,
    iconic: bool,
    focused: bool,
    /// Until then the system is still doing what was asked of it.
    busy: Instant,
    /// The X program does not know the place yet.
    fresh: bool,
}

#[derive(Default)]
struct All {
    wins: HashMap<(u16, u32), One>,
    spare: Vec<(WebviewWindow, u32)>,
    slots: u32,
    /// X coordinates start at the top left corner of all monitors.
    origin: (i32, i32),
    grabbed: Option<u16>,
    /// Displays with a program that follows the pointer everywhere, and whether a thread looks for it.
    watched: Vec<u16>,
    watching: bool,
    displays: Vec<u16>,
    looks: HashMap<u16, Look>,
}

pub struct Windows {
    stage: Arc<Stage>,
    web: Arc<Web>,
    todo: Receiver<(u16, Do)>,
    post: Sender<(u16, Do)>,
}

pub fn start(files: Files) -> std::io::Result<Windows> {
    let (post, todo) = channel();
    let stage = Stage::new(Some(Arc::new(Post(Mutex::new(post.clone())))), Screen { w: 1920, h: 1080, dpi: 96 }, vec![]);
    let web = Web::start(stage.clone(), Arc::new(Only(files)), Lock { password: None, key: myx_web::random() }, 0, false)?;
    Ok(Windows { stage, web, todo, post })
}

impl Windows {
    pub fn stage(&self) -> Arc<Stage> {
        self.stage.clone()
    }

    /// Goes to work once the program runs. The windows are made on a thread of their own: neither the X
    /// server nor the system's event loop may wait for that.
    pub fn open(self, app: AppHandle) {
        let w = Worker { app, stage: self.stage, web: self.web, post: self.post, all: Default::default(), screens: vec![] };
        std::thread::spawn(move || w.run(self.todo));
    }
}

struct Worker {
    app: AppHandle,
    stage: Arc<Stage>,
    web: Arc<Web>,
    post: Sender<(u16, Do)>,
    all: Arc<Mutex<All>>,
    screens: Vec<Monitor>,
}

impl Worker {
    fn run(mut self, todo: Receiver<(u16, Do)>) {
        self.look_at_screens();
        self.stock();
        let mut clip = system::Clipboard::new();
        loop {
            match todo.recv_timeout(Duration::from_millis(700)) {
                Ok((_, Do::Copied(c))) => clip.put(&c),
                Ok((d, what)) => self.act(d, what),
                Err(RecvTimeoutError::Timeout) => {
                    self.look_at_screens();
                    self.stock();
                    if let Some(c) = clip.news() {
                        let all = lock(&self.all).displays.clone();
                        all.into_iter().for_each(|d| self.stage.tell(d, HostEvent::Clipboard(c.clone())));
                    }
                }
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    }

    fn look_at_screens(&mut self) {
        let Ok(list) = self.app.available_monitors() else { return };
        let main = self.app.primary_monitor().ok().flatten();
        let found: Vec<(Rect, Rect, bool, String)> = list
            .iter()
            .map(|m| {
                let (p, s, w) = (m.position(), m.size(), m.work_area());
                let primary = main.as_ref().is_some_and(|x| x.position() == p);
                (Rect::new(p.x, p.y, s.width as i32, s.height as i32), Rect::new(w.position.x, w.position.y, w.size.width as i32, w.size.height as i32), primary, m.name().cloned().unwrap_or_default())
            })
            .collect();
        let Some(whole) = found.iter().map(|f| f.0).reduce(|a, b| a.join(&b)) else { return };
        let at = |r: Rect| Rect::new(r.x - whole.x, r.y - whole.y, r.w, r.h);
        let all: Vec<Monitor> = found.into_iter().map(|(a, w, primary, name)| Monitor { name, at: at(a), work: at(w), primary }).collect();
        if all == self.screens {
            return;
        }
        self.screens = all.clone();
        lock(&self.all).origin = (whole.x, whole.y);
        let dpi = (main.or_else(|| list.first().cloned()).map_or(1.0, |m| m.scale_factor()) * 96.0).round() as i32;
        self.stage.set_screen(Screen { w: whole.w, h: whole.h, dpi }, all);
    }

    /// A window of the system with the page in it, not yet shown.
    fn make(&self, frame: bool, popup: bool, look: Option<&Look>) -> tauri::Result<(WebviewWindow, u32)> {
        let slot = {
            let mut a = lock(&self.all);
            a.slots += 1;
            a.slots
        };
        let url = self.web.address().replacen("/?", "/xwindow.html?", 1) + &look.map(|l| format!("&c={:06x}", l.surface)).unwrap_or_default() + &format!("&s={slot}");
        let mut b = WebviewWindowBuilder::new(&self.app, format!("x-{slot}"), WebviewUrl::External(url.parse().expect("an address of our own")))
            .title("X")
            .visible(false)
            .decorations(frame)
            .theme(look.and_then(tone))
            .background_color(tauri::webview::Color(0, 0, 0, 255))
            .focused(!popup && !system::quiet())
            .inner_size(200.0, 100.0);
        // Without this the web view there stays black once the window was hidden or moved; the page has its own ground.
        #[cfg(target_os = "linux")]
        {
            b = b.transparent(true);
        }
        if popup {
            b = b.focusable(false).always_on_top(true).skip_taskbar(true).shadow(false);
        }
        Ok((b.build()?, slot))
    }

    fn stock(&self) {
        while lock(&self.all).spare.len() < READY {
            match self.make(false, true, None) {
                Ok(one) => lock(&self.all).spare.push(one),
                Err(_) => return,
            }
        }
    }

    fn window(&self, d: u16, w: u32) -> Option<WebviewWindow> {
        lock(&self.all).wins.get(&(d, w)).map(|o| o.window.clone())
    }

    /// The next reports of this window are the answer to what is asked of it now; then one look at the result.
    fn busy(&self, d: u16, w: u32) {
        if let Some(o) = lock(&self.all).wins.get_mut(&(d, w)) {
            o.busy = Instant::now() + SETTLE;
        }
        let post = self.post.clone();
        std::thread::spawn(move || {
            std::thread::sleep(SETTLE + Duration::from_millis(30));
            let _ = post.send((d, Do::Look(w)));
        });
    }

    fn act(&self, d: u16, what: Do) {
        match what {
            Do::Show { win, at, placed, popup, info } => {
                if let Err(e) = self.show(d, win, at, placed, popup, info) {
                    eprintln!("a window could not be made: {e}");
                }
            }
            Do::Hide(w) => self.hide(d, w),
            Do::Quit => {
                let all: Vec<u32> = lock(&self.all).wins.keys().filter(|k| k.0 == d).map(|k| k.1).collect();
                all.into_iter().for_each(|w| self.hide(d, w));
                let mut a = lock(&self.all);
                a.displays.retain(|x| *x != d);
                a.watched.retain(|x| *x != d);
            }
            Do::Place(w, at) => {
                let Some((x, same)) = lock(&self.all).wins.get_mut(&(d, w)).map(|o| (o.window.clone(), std::mem::replace(&mut o.at, at) == at)) else { return };
                if !same {
                    self.busy(d, w);
                    self.put(&x, at);
                }
            }
            Do::Info(w, info) => {
                let Some(x) = self.window(d, w) else { return };
                let old = lock(&self.all).wins.get_mut(&(d, w)).map(|o| std::mem::replace(&mut o.info, info.clone()));
                self.dress(&x, &info, old.as_ref());
            }
            Do::Focus(w) => {
                let Some(x) = self.window(d, w) else { return };
                let _ = x.unminimize();
                if !system::quiet() {
                    let _ = x.set_focus();
                }
            }
            Do::Iconify(w) => drop(self.window(d, w).map(|x| x.minimize())),
            Do::Drag(w, edge) => {
                use tauri_runtime::ResizeDirection::*;
                let Some(x) = self.window(d, w) else { return };
                let _ = match edge {
                    8 => x.start_dragging(),
                    n => x.as_ref().window().start_resize_dragging([NorthWest, North, NorthEast, East, SouthEast, South, SouthWest, West][n.min(7) as usize]),
                };
            }
            Do::State { win, maximized, full, above } => {
                let Some(x) = self.window(d, win) else { return };
                let _ = x.set_fullscreen(full);
                let _ = x.set_always_on_top(above);
                let was = lock(&self.all).wins.get_mut(&(d, win)).map(|o| std::mem::replace(&mut o.maximized, maximized));
                if was != Some(maximized) {
                    let _ = if maximized { x.maximize() } else { x.unmaximize() };
                }
            }
            Do::Grab(on) => lock(&self.all).grabbed = on.then_some(d),
            Do::Watch(on) => {
                let mut a = lock(&self.all);
                a.watched.retain(|x| *x != d);
                if on {
                    a.watched.push(d);
                    if !std::mem::replace(&mut a.watching, true) {
                        let (app, all, stage) = (self.app.clone(), self.all.clone(), self.stage.clone());
                        std::thread::spawn(move || follow(&app, &all, &stage));
                    }
                }
            }
            Do::Warp(x, y) => {
                let a = lock(&self.all);
                let Some((w, at)) = a.wins.iter().find(|(k, o)| k.0 == d && o.focused).map(|(_, o)| (o.window.clone(), o.at)) else { return };
                drop(a);
                let _ = w.set_cursor_position(PhysicalPosition::new(x - at.x, y - at.y));
            }
            Do::Look(w) => look(&self.all, &self.stage, d, w),
            Do::Theme(l) => {
                let all: Vec<WebviewWindow> = {
                    let mut a = lock(&self.all);
                    match &l {
                        Some(l) => drop(a.looks.insert(d, l.clone())),
                        None => drop(a.looks.remove(&d)),
                    }
                    a.wins.iter().filter(|(k, o)| k.0 == d && !o.popup).map(|(_, o)| o.window.clone()).collect()
                };
                for x in all {
                    let _ = x.set_theme(l.as_ref().and_then(tone));
                    let _ = x.eval(format!("document.documentElement.style.setProperty('--surface', '#{:06x}')", l.as_ref().map_or(0, |l| l.surface)));
                }
            }
            Do::Copied(_) => {}
        }
    }

    fn show(&self, d: u16, win: u32, at: Rect, placed: bool, popup: bool, info: TopInfo) -> tauri::Result<()> {
        let spare = if popup { lock(&self.all).spare.pop() } else { None };
        let (x, slot) = match spare {
            Some(s) => s,
            None => {
                let l = lock(&self.all).looks.get(&d).cloned();
                self.make(info.frame && !popup, popup, l.as_ref())?
            }
        };
        {
            let mut a = lock(&self.all);
            if !a.displays.contains(&d) {
                a.displays.push(d);
            }
            let one = One { window: x.clone(), slot, popup, at, info: info.clone(), maximized: false, iconic: false, focused: false, busy: Instant::now() + SETTLE, fresh: !placed && !popup };
            a.wins.insert((d, win), one);
        }
        self.stage.assign(slot, Some((d, win)));
        if !popup {
            self.dress(&x, &info, None);
            let (all, stage) = (self.all.clone(), self.stage.clone());
            x.on_window_event(move |e| heard(&all, &stage, d, win, e));
        }
        if placed || popup {
            self.put(&x, at);
        } else {
            let _ = x.set_size(PhysicalSize::new(at.w.max(1) as u32, at.h.max(1) as u32));
        }
        // The program may be gone already.
        if popup {
            x.show()?;
        } else {
            crate::present(&x);
            // The frame is known only now.
            if placed {
                self.put(&x, at);
            }
            self.busy(d, win);
        }
        Ok(())
    }

    fn hide(&self, d: u16, w: u32) {
        let Some(o) = lock(&self.all).wins.remove(&(d, w)) else { return };
        self.stage.assign(o.slot, None);
        if o.popup && lock(&self.all).spare.len() < MOST {
            let _ = o.window.hide();
            lock(&self.all).spare.push((o.window, o.slot));
        } else {
            let _ = o.window.destroy();
        }
    }

    /// The content to its place; the frame lies around it.
    fn put(&self, x: &WebviewWindow, at: Rect) {
        let o = lock(&self.all).origin;
        let edge = match (x.inner_position(), x.outer_position()) {
            (Ok(i), Ok(u)) => (i.x - u.x, i.y - u.y),
            _ => (0, 0),
        };
        let _ = x.set_size(PhysicalSize::new(at.w.max(1) as u32, at.h.max(1) as u32));
        let _ = x.set_position(PhysicalPosition::new(at.x + o.0 - edge.0, at.y + o.1 - edge.1));
    }

    /// Title, icon and the sizes the program allows.
    fn dress(&self, x: &WebviewWindow, i: &TopInfo, old: Option<&TopInfo>) {
        if old.is_none_or(|o| o.title != i.title) {
            let _ = x.set_title(&i.title);
        }
        if old.is_none_or(|o| o.icon != i.icon) {
            if let Some((w, h, px)) = &i.icon {
                let rgba: Vec<u8> = px.iter().flat_map(|p| [(p >> 16) as u8, (p >> 8) as u8, *p as u8, (p >> 24) as u8]).collect();
                let _ = x.set_icon(tauri::image::Image::new_owned(rgba, *w as u32, *h as u32));
            }
        }
        if old.is_none_or(|o| (o.min, o.max) != (i.min, i.max)) {
            let size = |s: (i32, i32)| (s.0 > 0 && s.1 > 0).then(|| PhysicalSize::new(s.0 as u32, s.1 as u32));
            let _ = x.set_min_size(size(i.min));
            let _ = x.set_max_size(size(i.max));
            let _ = x.set_resizable(i.max.0 <= 0 || i.min != i.max);
        }
        if old.is_some_and(|o| o.frame != i.frame) {
            let _ = x.set_decorations(i.frame);
        }
    }
}

/// Looks for the pointer while a program wants to know it everywhere. Over the inside of a window its page
/// tells it.
fn follow(app: &AppHandle, all: &Arc<Mutex<All>>, stage: &Arc<Stage>) {
    let mut last = None;
    loop {
        std::thread::sleep(Duration::from_millis(30));
        let (watched, origin) = {
            let mut a = lock(all);
            if a.watched.is_empty() {
                a.watching = false;
                return;
            }
            (a.watched.clone(), a.origin)
        };
        // Asked without the lock: the system's event loop answers.
        let Ok(p) = app.cursor_position() else { continue };
        let at = (p.x as i32 - origin.0, p.y as i32 - origin.1);
        if last.replace(at) == Some(at) || lock(all).wins.values().any(|o| !o.iconic && o.at.has(at.0, at.1)) {
            continue;
        }
        watched.into_iter().for_each(|d| stage.tell(d, HostEvent::Motion { win: None, x: at.0, y: at.1 }));
    }
}

/// What the system says about a window (on its event loop: nothing here waits).
fn heard(all: &Arc<Mutex<All>>, stage: &Arc<Stage>, d: u16, w: u32, e: &WindowEvent) {
    match e {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            stage.tell(d, HostEvent::Close(w));
        }
        WindowEvent::Focused(on) => {
            if let Some(o) = lock(all).wins.get_mut(&(d, w)) {
                o.focused = *on;
            }
            if !on {
                // A menu is open and the user went to another program: the menu closes as after a click beside it.
                let (all, stage) = (all.clone(), stage.clone());
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(200));
                    let a = lock(&all);
                    let Some(g) = a.grabbed.filter(|_| !a.wins.values().any(|o| o.focused)) else { return };
                    drop(a);
                    for down in [true, false] {
                        stage.tell(g, HostEvent::Button { win: None, n: 1, down, x: -1, y: -1 });
                    }
                });
            }
            look(all, stage, d, w);
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => look(all, stage, d, w),
        _ => {}
    }
}

/// Compares a window with what the X program knows, and tells it the difference.
fn look(all: &Arc<Mutex<All>>, stage: &Arc<Stage>, d: u16, w: u32) {
    let Some(x) = lock(all).wins.get(&(d, w)).filter(|o| !o.popup && o.busy <= Instant::now()).map(|o| o.window.clone()) else { return };
    // Asked without the lock: the system's event loop may want it.
    let (iconic, maximized) = (x.is_minimized().unwrap_or(false), x.is_maximized().unwrap_or(false));
    let (Ok(p), Ok(s)) = (x.inner_position(), x.inner_size()) else { return };
    let mut tell = vec![];
    {
        let mut a = lock(all);
        let origin = a.origin;
        let Some(o) = a.wins.get_mut(&(d, w)) else { return };
        if o.iconic != iconic {
            o.iconic = iconic;
            tell.push(HostEvent::Iconic { win: w, on: iconic });
        }
        if !iconic {
            if o.maximized != maximized {
                o.maximized = maximized;
                tell.push(HostEvent::Maximized { win: w, on: maximized });
            }
            let now = Rect::new(p.x - origin.0, p.y - origin.1, s.width as i32, s.height as i32);
            if now.w > 0 && now.h > 0 {
                if (now.w, now.h) != (o.at.w, o.at.h) {
                    tell.push(HostEvent::Resized { win: w, w: now.w, h: now.h });
                }
                if (now.x, now.y) != (o.at.x, o.at.y) || o.fresh {
                    tell.push(HostEvent::Moved { win: w, x: now.x, y: now.y });
                }
                o.at = now;
                o.fresh = false;
            }
        }
    }
    tell.into_iter().for_each(|e| stage.tell(d, e));
}
