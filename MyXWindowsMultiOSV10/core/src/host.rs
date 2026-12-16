//! The border between the engine and the computer's own windows. The engine tells a `Host` what to show;
//! the host reports input and what the user does with the windows.
use crate::keys::Keymap;
use crate::region::Rect;
use crate::surface::SurfRef;
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Screen {
    pub w: i32,
    pub h: i32,
    pub dpi: i32,
}

/// What a window's title bar and frame need to know, from the window's properties.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TopInfo {
    pub title: String,
    /// Sizes of the content: smallest, largest (0 = no limit), and the step and base of resizing.
    pub min: (i32, i32),
    pub max: (i32, i32),
    pub inc: (i32, i32),
    pub base: (i32, i32),
    /// Width, height and ARGB pixels.
    pub icon: Option<(i32, i32, Vec<u32>)>,
    pub frame: bool,
}

pub struct CursorDef {
    /// The glyph number in the standard cursor font, when it is one of those.
    pub standard: Option<u16>,
    pub w: i32,
    pub h: i32,
    pub hot: (i32, i32),
    pub argb: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Monitor {
    pub name: String,
    pub at: Rect,
    /// Without the task bar.
    pub work: Rect,
    pub primary: bool,
}

/// What is copied: text with plain line ends, or a picture as PNG.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Clip {
    pub text: Option<String>,
    pub png: Option<Vec<u8>>,
}

/// The colours of the program's theme (0xRRGGBB), for frames and for programs that take them.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Look {
    pub dark: bool,
    /// Light or dark as the system is now, and to change with it.
    pub system: bool,
    pub bg: u32,
    pub surface: u32,
    pub text: u32,
    pub border: u32,
    pub accent: u32,
}

pub enum HostCmd {
    /// The colours of frames and of what no program paints; None: those of the system.
    Look(Option<Look>),
    /// A top-level window appears. `placed` is false when the program leaves the position to us.
    Show { win: u32, at: Rect, placed: bool, popup: bool, owner: u32, info: TopInfo, surface: SurfRef, shape: Option<Vec<Rect>> },
    Hide(u32),
    Configure { win: u32, at: Rect },
    Raise(u32),
    Lower(u32),
    Info(u32, TopInfo),
    Shape(u32, Option<Vec<Rect>>),
    Damage(u32, Rect),
    Cursor(Option<Arc<CursorDef>>),
    Focus(u32),
    Iconify(u32),
    Warp(i32, i32),
    /// A program holds the pointer: clicks outside of its windows must be reported too.
    Grab(bool),
    /// A program follows the pointer everywhere (eyes do): moves outside of its windows must be reported too.
    Watch(bool),
    Bell(i32),
    /// The user drags the window by a place inside: an edge to size it by (0 to 7, from the top left
    /// clockwise), or 8 to move it.
    Drag { win: u32, edge: u8 },
    State { win: u32, maximized: bool, full: bool, above: bool },
    /// A program copied something.
    Clipboard(Clip),
    Quit,
}

pub enum HostEvent {
    /// The pointer moved, over one of our windows or (None) elsewhere. Root coordinates.
    Motion { win: Option<u32>, x: i32, y: i32 },
    Button { win: Option<u32>, n: u8, down: bool, x: i32, y: i32 },
    Key { code: u8, down: bool },
    Focus(Option<u32>),
    Close(u32),
    Moved { win: u32, x: i32, y: i32 },
    Resized { win: u32, w: i32, h: i32 },
    Iconic { win: u32, on: bool },
    Keymap(Keymap),
    /// Finished text of an input method.
    Text(String),
    /// Something was copied on this computer.
    Clipboard(Clip),
    Screen(Screen, Vec<Monitor>),
    Maximized { win: u32, on: bool },
    /// Caps Lock and Num Lock as they are now.
    Locks { caps: bool, num: bool },
}

pub trait Host: Send {
    fn send(&mut self, cmd: HostCmd);
    fn screen(&self) -> Screen;
    fn keymap(&self) -> Option<Keymap> {
        None
    }
    fn monitors(&self) -> Vec<Monitor> {
        vec![]
    }
    /// Where the pointer is now, in root coordinates, when the system can tell.
    fn pointer(&self) -> Option<(i32, i32)> {
        None
    }
}

/// A host without a screen, for tests: it only records what it was told.
#[derive(Clone)]
pub struct Headless {
    pub log: Arc<Mutex<Vec<HostCmd>>>,
    pub screen: Screen,
}

impl Headless {
    pub fn new(w: i32, h: i32) -> Self {
        Headless { log: Default::default(), screen: Screen { w, h, dpi: 96 } }
    }
}

impl Host for Headless {
    fn send(&mut self, cmd: HostCmd) {
        self.log.lock().unwrap().push(cmd);
    }
    fn screen(&self) -> Screen {
        self.screen
    }
}
